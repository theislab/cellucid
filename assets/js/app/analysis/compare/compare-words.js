/**
 * @fileoverview What Compare results says of two comparisons drawn against
 * each other: its one line, what they differ in, the facts behind the line's
 * (i), and what an agent and a methods text read.
 *
 * Two lists of significant genes never say what differs between two
 * comparisons: a gene can miss a cutoff in one by a little. The words say so
 * wherever a person would read it off the picture, and name the test that
 * answers (`Differential expression › Within`).
 *
 * Words only: no number depends on them.
 *
 * @module analysis/compare/compare-words
 */

import { countNoun, formatCount, formatCountOf, formatNames, formatShare, formatSignificant } from '../../../utils/format-units.js';
import { lowerFirst } from '../../../utils/text-case.js';
import { idNumber } from '../../history/model.js';
import { OVER_NOTHING } from './compared-pair.js';

/** @typedef {import('./compared-results.js').ComparedResults} ComparedResults */
/** @typedef {import('./compared-results.js').JoinedComparison} JoinedComparison */
/** @typedef {import('./compared-pair.js').ComparedPair} ComparedPair */

/** @param {{of: 'genes'|'sets'}} compared */
export const nounOf = ({ of }) => (of === 'sets' ? 'set' : 'gene');

/** What a run by limma-trend does to a change drawn. */
export const LOW_GENES = 'limma-trend shows the change of a gene with under 20 counts a sample about a fifth too small, so two cell types can differ here only by how much they express it. A run by edgeR quasi-likelihood shows it whole.';

/** @typedef {Pick<JoinedComparison, 'contrast'|'within'|'name'|'run'|'step'>} Named */

const allSame = values => values.every(value => value === values[0]);

/** Some comparisons by what they differ in alone, the cells they are within or what they compared; one by itself by its whole name. @param {ReadonlyArray<Named>} comparisons */
function whatSetsApart(comparisons) {
  const [contrasts, withins] = [comparisons.map(({ contrast }) => contrast), comparisons.map(({ within }) => within)];
  if (comparisons.length > 1 && allSame(withins)) return contrasts;
  return comparisons.length > 1 && allSame(contrasts) && !withins.includes(null) ? withins : comparisons.map(({ name }) => name);
}

/**
 * What each of some comparisons is called beside the others: by what they
 * differ in alone, since a name's shared start is what a narrow list or axis
 * has the room for. Two that are still called alike say their run, or the
 * step that made them.
 *
 * @param {ReadonlyArray<Named>} comparisons
 * @returns {string[]}
 */
export function namesApart(comparisons) {
  const names = whatSetsApart(comparisons);
  return names.map((name, at) => {
    const alike = comparisons.filter((_, other) => names[other] === name);
    if (alike.length === 1) return name;
    return new Set(alike.map(({ run }) => run)).size === alike.length ? `${name}, ${comparisons[at].run}` : `${name} (step ${idNumber(comparisons[at].step)})`;
  });
}

/**
 * The results of a list to choose from, each by its one comparison, as those
 * are told apart, or by its run, and by its step.
 *
 * @param {ReadonlyArray<{step: string, comparisons: ReadonlyArray<Named & {group: string|null}>}>} results
 * @returns {string[]}
 */
export function resultNames(results) {
  const alone = results.flatMap(({ comparisons }) => (comparisons[0].group === null ? [comparisons[0]] : []));
  const names = whatSetsApart(alone);
  return results.map(({ step, comparisons: [first] }) => `${first.group === null ? names[alone.indexOf(first)] : first.run} (step ${idNumber(step)})`);
}

/** Two comparisons as the picture names them. @param {Named} first @param {Named} second */
export function namesOfPair(first, second) {
  const [one, two] = namesApart([first, second]);
  return { first: one, second: two };
}

/** The two in a title, what they share before them: "stim vs ctrl: CD14+ Monocytes against CD4 T cells". @param {Named} first @param {Named} second */
export function pairTitle(first, second) {
  const names = namesOfPair(first, second);
  const shared = first.contrast === second.contrast ? first.within === second.within ? null : first.contrast : first.within === second.within ? first.within : null;
  return `${shared === null ? '' : `${shared}: `}${names.first} against ${names.second}`;
}

/** A comparison in full: its name, its run and its step. @param {Named} comparison */
export const wholeName = ({ name, run, step }) => `${name} (${run}, step ${idNumber(step)})`;

/** The correlation, as the line says it. */
const correlationWords = ({ correlation, names }) => (!Number.isNaN(correlation) ? `Spearman ${correlation.toFixed(2)}` : names.length < 3 ? 'Too few to correlate' : 'No correlation');

/** What the two differ in beside what they compare, in a line: "test (Wilcoxon rank-sum, t-test) · matrix (X, raw.X)"; '' where nothing. @param {ReturnType<typeof import('./compared-pair.js').madeApart>} apart */
const apartWords = apart => apart.map(({ what, first, second }) => `${what} (${first}, ${second})`).join(' · ');

/** What cells the two share, a sentence, or null where they share none. @param {ReturnType<typeof import('./compared-pair.js').cellsShared>} cells */
function sharedCellsWords({ shared, categories }) {
  if (shared === 'no') return null;
  const alike = 'Shared cells alone make two comparisons look alike.';
  if (shared === 'maybe') return `Their settings do not say whether they share cells. ${alike}`;
  return `${categories.length === 0 ? 'Both hold some of the same cells' : `Both hold the cells of ${formatNames(categories)}`}. ${alike}`;
}

/**
 * What the picture must not be read for, under it: a line, and why with what
 * answers it.
 *
 * @param {ComparedResults} compared
 * @param {ReturnType<typeof import('./ask-difference.js').differenceAsked>} difference
 */
export function noDifferenceWords(compared, { lacking }) {
  return {
    text: 'In one only is not yet a difference',
    detail: `A ${nounOf(compared)} significant in one only may just miss the cutoff in the other. ${
      lacking === null ? 'Test the difference opens Differential expression with the question filled in.'
        : `Differential expression tests the difference itself, Within: One category against another. ${lacking}`}`,
  };
}

/**
 * The result line and the facts behind its (i).
 *
 * @param {ComparedResults} compared
 * @param {{first: JoinedComparison, second: JoinedComparison, pair: ComparedPair, apart: Array<{what: string, first: string, second: string}>,
 *   cells: ReturnType<typeof import('./compared-pair.js').cellsShared>}} drawn
 * @returns {{text: string, facts: import('../shared/result-facts.js').ResultFact[]}}
 */
export function pairWords(compared, { first, second, pair, apart, cells }) {
  const noun = nounOf(compared);
  const count = pair.names.length;
  const names = namesOfPair(first, second);
  const { alikeBoth, onlyIn } = pair;
  const comparisonFact = comparison => `${wholeName(comparison)}, ${comparison.units}. Above 0: ${lowerFirst(comparison.up)}.`;
  /** @type {import('../shared/result-facts.js').ResultFact[]} */
  const facts = [];
  /** @type {(label: string, value: string, tone?: 'info'|null) => void} */
  const add = (label, value, tone = null) => { facts.push({ label, value, tone }); };
  add('First', comparisonFact(first));
  add('Second', comparisonFact(second));
  if (apart.length > 0) add('They differ in', `${apartWords(apart)}.`, 'info');
  const sharing = sharedCellsWords(cells);
  if (sharing !== null) add('Cells', sharing, 'info');
  if (onlyIn.some(only => only > 0)) {
    add('Tested in one only', `${formatCountOf(onlyIn[0], noun)} in ${names.first}, ${formatCount(onlyIn[1])} in ${names.second}. They are no points: not tested is not "no change".`);
  }
  if (alikeBoth.count > 0) {
    add('Significant in both', `${formatCountOf(alikeBoth.count, noun)}, ${formatShare(pair.counts[0], alikeBoth.count)} in the same direction${
      Number.isNaN(alikeBoth.correlation) ? '' : `; Spearman ${alikeBoth.correlation.toFixed(2)} among them, stronger because they were chosen`}.`);
  }
  if ([first, second].some(({ measure }) => measure.low === 'pulled')) {
    add('Low genes', LOW_GENES, 'info');
  }
  if ([[first, pair.x], [second, pair.y]].some(([{ measure }, changes]) => measure.low === 'far' && changes.some(change => Math.abs(change) >= OVER_NOTHING))) {
    add('Far points', `A change of ${OVER_NOTHING} or more is of a gene that one side does not express: a ratio over almost nothing. The axes end before it, and a triangle stands for it.`, 'info');
  }
  if (Number.isNaN(pair.correlation) && count >= 3) add('No correlation', 'In one of the two every change is the same.');
  add('No p-value', `${noun === 'gene' ? 'Genes' : 'Sets'} are not independent of each other, so none is given for the correlation.`);
  return { text: `${correlationWords(pair)} · ${formatCountOf(count, noun)}`, facts };
}

/** What an agent and a step read of the two: the kinds with their counts. @param {ComparedPair} pair */
export function kindsWords({ counts: [alike, opposite, onlyFirst, onlySecond, neither] }, names) {
  return `significant in both and alike ${formatCount(alike)}, in both and opposite ${formatCount(opposite)}, only in ${names.first} ${formatCount(onlyFirst)}, only in ${names.second} ${formatCount(onlySecond)}, in neither ${formatCount(neither)}`;
}

/** What was compared and how, a methods sentence. */
export function pairMethods(compared, { first, second, pair }, { maxAdjP, minChange }) {
  const noun = nounOf(compared);
  const [one, two] = first.name === second.name ? namesApart([first, second]) : [first.name, second.name];
  return `The ${first.measure.axis} of ${one} was compared with the ${second.measure.axis} of ${two} over the ${formatCountOf(pair.names.length, noun)} tested in both${
    Number.isNaN(pair.correlation) ? '' : ` (Spearman ${pair.correlation.toFixed(2)})`}; a ${noun} counts as significant in a comparison at an adjusted p of at most ${formatSignificant(maxAdjP)}${
    minChange === 0 ? '' : ` and a change of at least ${formatSignificant(minChange)}`}. No difference between the two comparisons was tested.`;
}

/** The results compared, as a title says them: "Marker genes of cell_type", "3 comparisons of 2 results". @param {ComparedResults} compared */
export function comparedTitle({ comparisons }) {
  const runs = new Set(comparisons.map(({ step, analysis }) => `${step} ${analysis}`));
  const { run, name } = comparisons[0];
  if (comparisons.length === 1) return name;
  return runs.size === 1 ? run : `${formatCount(comparisons.length)} ${countNoun(comparisons.length, 'comparison')} of ${formatCountOf(runs.size, 'result')}`;
}

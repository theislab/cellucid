/**
 * @fileoverview What Compare results says of its heatmap: its line, the facts
 * behind the line's (i), and what a methods text and an agent read.
 *
 * Words only: no number depends on them.
 *
 * @module analysis/compare/heatmap-words
 */

import { formatCount, formatCountOf, formatNames, formatSignificant } from '../../../utils/format-units.js';
import { lowerFirst, upperFirst } from '../../../utils/text-case.js';
import { OVER_NOTHING, cellsShared, madeApart } from './compared-pair.js';
import { isStarred } from './compared-heatmap.js';
import { LOW_GENES, namesApart, nounOf } from './compare-words.js';

/** @typedef {import('./compared-results.js').ComparedResults} ComparedResults */

/**
 * @typedef {Object} DrawnHeatmap
 * @property {import('./compared-heatmap.js').ComparedHeatmap} heatmap
 * @property {import('./compared-results.js').JoinedComparison[]} comparisons - In the order drawn
 * @property {{name: string, count: number, absent: string[]}|null} chosen - The genes a person chose, by the set's name, and those no result has; null: the strongest of each
 */

const pairsOf = list => list.flatMap((one, at) => list.slice(at + 1).map(other => [one, other]));

/** How the rows stand, in the (i) and in a methods sentence. */
const ORDER = Object.freeze({
  shared: 'Those significant in most comparisons first, a line where fewer share them.', listed: 'As chosen, or the strongest of each comparison in turn.',
  tree: 'Beside those whose changes are alike, by average linkage of Euclidean distances. One not tested counts as no change there.',
});
const ORDERED = Object.freeze({ shared: ', ordered by the number of comparisons each is significant in', listed: '', tree: ', rows and columns ordered by average linkage of Euclidean distances, a change not tested counted as none' });

/** What the rows are. */
const rowsWords = (noun, { chosen }, { top, maxAdjP }) => (chosen === null
  ? `The ${formatCount(top)} strongest of each comparison: significant (adjusted p of at most ${formatSignificant(maxAdjP)}), by adjusted p, then by the size of the change`
  : `The ${noun}s of ${chosen.name}`);

/**
 * @param {ComparedResults} compared
 * @param {DrawnHeatmap} drawn
 * @param {{top: number, maxAdjP: number}} options
 * @returns {{text: string, facts: import('../shared/result-facts.js').ResultFact[]}}
 */
export function heatmapWords(compared, drawn, options) {
  const { heatmap, comparisons, chosen } = drawn;
  const noun = nounOf(compared);
  const names = namesApart(comparisons);
  /** @type {import('../shared/result-facts.js').ResultFact[]} */
  const facts = [];
  /** @type {(label: string, value: string, tone?: 'info'|null) => void} */
  const add = (label, value, tone = null) => { facts.push({ label, value, tone }); };
  add(noun === 'gene' ? 'Genes' : 'Sets', `${rowsWords(noun, drawn, options)}.${chosen === null || chosen.absent.length === 0 ? '' : ` In none of the results: ${formatNames(chosen.absent)}.`}`);
  add('Order', ORDER[heatmap.order]);
  const far = comparisons.some(({ measure }, c) => measure.low === 'far' && heatmap.change.some(row => Math.abs(row[c]) >= OVER_NOTHING));
  add('Color', `${upperFirst(comparisons[0].measure.axis)}, up to ${formatSignificant(heatmap.limit, 2)} on both sides.${
    far ? ` A change of ${OVER_NOTHING} or more has the last color: a ratio over almost nothing, of a gene that one side does not express.` : ''}`);
  const squares = heatmap.why.flat();
  const untested = squares.filter(why => why !== null).length;
  if (untested > 0) add('Not tested', `${formatCount(untested)} of ${formatCountOf(squares.length, 'square')}, gray: not tested is not "no change". Point at one for why.`);
  const unstarred = names.filter((_, c) => !isStarred(comparisons[c]));
  if (unstarred.length > 0) {
    add('No stars', `The cells were the observations${unstarred.length === names.length ? '' : ` in ${formatNames(unstarred)}`}. With thousands of cells nearly every gene would have three, however small its change: a run with Replicates has stars.`, 'info');
  }
  const apart = [...new Set(pairsOf(comparisons).flatMap(([one, other]) => madeApart(one, other).map(({ what }) => what)))];
  if (apart.length > 0) add('They differ in', `${apart.join(', ')}. Draw two against each other for how.`, 'info');
  if (pairsOf(comparisons).some(([one, other]) => cellsShared(one, other).shared === 'yes')) add('Cells', 'Some of the comparisons hold the same cells. Shared cells alone make two comparisons look alike.', 'info');
  if (comparisons.some(({ measure }) => measure.low === 'pulled')) add('Low genes', LOW_GENES, 'info');
  return { text: `${formatCountOf(heatmap.places.length, noun)} · ${formatCountOf(comparisons.length, 'comparison')}`, facts };
}

/** What was drawn and how, a methods sentence. @param {ComparedResults} compared @param {DrawnHeatmap} drawn @param {{top: number, maxAdjP: number}} options */
export function heatmapMethods(compared, drawn, options) {
  const { comparisons, heatmap } = drawn;
  const noun = nounOf(compared);
  const starred = comparisons.filter(isStarred).length;
  const rows = rowsWords(noun, drawn, options);
  return `The ${comparisons[0].measure.axis} of ${formatCountOf(heatmap.places.length, noun)} was drawn for ${formatCountOf(comparisons.length, 'comparison')} (${lowerFirst(rows)})${ORDERED[heatmap.order]}${
    starred === 0 ? '' : '; stars: adjusted p of at most 0.05, 0.01 and 0.001 in the comparison\'s own test'}. No difference between comparisons was tested.`;
}

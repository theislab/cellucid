/**
 * @fileoverview Which genes, or sets, the heatmap of Compare results draws,
 * in which order, and what each of its cells says: a row a gene, a column a
 * comparison, its change there.
 *
 * A star is a claim of a comparison's own test. Where the cells were its
 * observations nearly every gene would have three (thousands of cells of a
 * few donors), so such a comparison has none
 * (37_decisions_analysis.md#analysis-compare-stars).
 *
 * Pure (importable in Node).
 *
 * @module analysis/compare/compared-heatmap
 */

import { ContractError } from '../../../utils/errors.js';
import { starsOf } from '../stats/significance.js';
import { OVER_NOTHING } from './compared-pair.js';
import { rowsOf, whyUntested } from './compared-results.js';

/** @typedef {import('./compared-results.js').ComparedResults} ComparedResults */
/** @typedef {import('./compared-results.js').JoinedComparison} JoinedComparison */

/** Whether the test of a comparison is of what its cells came from, and its adjusted p a claim to star. @param {JoinedComparison} comparison */
export const isStarred = ({ observations, of }) => of === 'sets' || observations === 'samples';

/**
 * @typedef {Object} ComparedHeatmap
 * @property {number[]} places - The genes drawn, from the top, by their places in the list
 * @property {number[][]} change - By row, each comparison's; NaN: not tested there
 * @property {number[][]} adjustedP
 * @property {string[][]} stars
 * @property {Array<Array<string|null>>} why - Why it was not tested; null where it was
 * @property {number[]} shared - In how many comparisons each is significant
 * @property {number} limit - The change the colors end at, on both sides
 * @property {'shared'|'listed'|'tree'} order - How its rows stand; `auto` is one of the first two
 */

/**
 * Why some comparisons have no heatmap in common, or null: one bar of colors
 * says one number. Of comparisons known by name alone it is not known.
 * @param {ReadonlyArray<{measure?: JoinedComparison['measure']}>} comparisons
 */
export function heatmapRefusal(comparisons) {
  const numbers = new Map(comparisons.flatMap(({ measure }) => (measure === undefined ? [] : [[measure.id, measure.axis]])));
  if (numbers.size <= 1) return null;
  const [one, other] = numbers.values();
  return one === other ? 'the changes are not one number' : `the numbers differ: ${one}, ${other}`;
}

/** The strongest of a comparison's significant genes: by adjusted p, then by the size of the change, a ratio over almost nothing last. */
function strongest(comparison, { top, maxAdjP, minChange }) {
  const { at, change, adjustedP, measure } = comparison;
  const isFar = row => (measure.low === 'far' && Math.abs(change[row]) >= OVER_NOTHING ? 1 : 0);
  const significant = [];
  for (let row = 0; row < at.length; row++) if (adjustedP[row] <= maxAdjP && Math.abs(change[row]) >= minChange) significant.push(row);
  return significant.sort((a, b) => isFar(a) - isFar(b) || adjustedP[a] - adjustedP[b] || Math.abs(change[b]) - Math.abs(change[a]) || a - b).slice(0, top).map(row => at[row]);
}

/**
 * The heatmap of some comparisons: of the genes given, else of the strongest
 * of each comparison.
 *
 * @param {ComparedResults} compared
 * @param {{places: number[]|null, top: number, maxAdjP: number, minChange: number, order: 'auto'|'shared'|'listed'|'tree', limit: number}} options - `order`,
 *   `auto`: by how many comparisons share a gene, where that is counted by tests across samples; by cells nearly all share each. `limit`: where the colors end; 0: at the largest change drawn
 * @returns {ComparedHeatmap}
 */
export function comparedHeatmap(compared, { places: given, top, maxAdjP, minChange, order: asked, limit }) {
  const { comparisons } = compared;
  const order = asked !== 'auto' ? asked : given === null && comparisons.every(isStarred) ? 'shared' : 'listed';
  const refused = heatmapRefusal(comparisons);
  if (refused !== null) throw new ContractError('compare-heatmap-numbers', `One heatmap is of one number: ${refused}`);
  const places = [...new Set(given ?? comparisons.flatMap(comparison => strongest(comparison, { top, maxAdjP, minChange })))];
  const rows = comparisons.map(comparison => rowsOf(compared, comparison));
  const each = read => place => comparisons.map((comparison, c) => read(comparison, rows[c][place], place, c));
  const numberIn = key => each((comparison, row) => (row >= 0 ? comparison[key][row] : NaN));
  const [changeAt, adjustedAt] = [numberIn('change'), numberIn('adjustedP')];
  const significantAt = new Map(places.map(place => {
    const [change, adjusted] = [changeAt(place), adjustedAt(place)];
    return [place, comparisons.flatMap((_, c) => (adjusted[c] <= maxAdjP && Math.abs(change[c]) >= minChange ? [c] : []))];
  }));
  if (order === 'shared') {
    const strengthOf = new Map(places.map(place => [place, Math.max(...significantAt.get(place).map(c => changeAt(place)[c]), -Infinity)]));
    places.sort((a, b) => {
      const [one, other] = [significantAt.get(a), significantAt.get(b)];
      const first = one.findIndex((c, at) => c !== other[at]);
      return other.length - one.length || (first === -1 ? 0 : one[first] - other[first]) || strengthOf.get(b) - strengthOf.get(a) || a - b;
    });
  }
  const change = places.map(changeAt);
  const adjustedP = places.map(adjustedAt);
  const ends = change.flatMap(row => row.map((value, c) => (Number.isNaN(value) || (comparisons[c].measure.low === 'far' && Math.abs(value) >= OVER_NOTHING) ? 0 : Math.abs(value))));
  return {
    places, change, adjustedP,
    stars: adjustedP.map(row => row.map((p, c) => (isStarred(comparisons[c]) ? starsOf(p) : ''))),
    why: places.map(each((comparison, _row, place, c) => whyUntested(comparison, place, rows[c]))),
    shared: places.map(place => significantAt.get(place).length),
    limit: limit > 0 ? limit : ends.reduce((most, size) => Math.max(most, size), 0) || 1,
    order,
  };
}

/** A heatmap with its rows and its comparisons in another order. @param {ComparedHeatmap} heatmap @param {number[]} rows @param {number[]} columns @returns {ComparedHeatmap} */
export function inOrder({ places, change, adjustedP, stars, why, shared, limit, order }, rows, columns) {
  const across = list => rows.map(row => columns.map(column => list[row][column]));
  return { places: rows.map(row => places[row]), change: across(change), adjustedP: across(adjustedP), stars: across(stars), why: across(why), shared: rows.map(row => shared[row]), limit, order };
}

/** The matrix a tree is made of: each change as it is colored, no further than the colors go, and none where nothing was tested. @param {ComparedHeatmap} heatmap */
export function matrixOf({ change, limit }) {
  const values = Float64Array.from(change.flat(), value => (Number.isNaN(value) ? 0 : Math.max(-limit, Math.min(limit, value))));
  return { values, nRows: change.length, nCols: change[0]?.length ?? 0 };
}

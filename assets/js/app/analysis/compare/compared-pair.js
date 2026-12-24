/**
 * @fileoverview Two comparisons against each other: the genes or sets both
 * tested, where each lies by its change in the one and in the other, how
 * alike the changes are, and what the two differ in beside what they
 * compare.
 *
 * A gene one of them did not test is no point: no test is not "no change",
 * and it is counted apart.
 *
 * The correlation is Spearman's over every gene tested in both, none chosen
 * first: genes chosen for being significant in both agree more because they
 * were chosen (`alikeBoth`). No p-value goes with it, since genes are not
 * independent of each other.
 *
 * Pure (importable in Node).
 *
 * @module analysis/compare/compared-pair
 */

import { ContractError } from '../../../utils/errors.js';
import { computeCorrelation } from '../operations/correlation.js';
import { comparisonName } from './comparison.js';
import { rowsOf } from './compared-results.js';

/** @typedef {import('./comparison.js').ComparisonWords} ComparisonWords */
/** @typedef {import('./compared-results.js').JoinedComparison} JoinedComparison */

/** Where a gene lies: significant in both and alike, in both and opposite, in the first only, in the second only, in neither. */
export const PAIR_KINDS = Object.freeze(['alike', 'opposite', 'first', 'second', 'neither']);

/** From this size on, a fold change of cells is over the mean of a side that has next to no count of the gene (`comparison.js` `LowGenes` `far`). */
export const OVER_NOTHING = 15;

/**
 * @typedef {Object} ComparedPair
 * @property {number[]} places - Of each point, its place in the list of all
 * @property {string[]} names
 * @property {Float64Array} x - Its change in the first comparison
 * @property {Float64Array} y - Its change in the second
 * @property {Float64Array} adjustedX
 * @property {Float64Array} adjustedY
 * @property {Uint8Array} kind - Its place in `PAIR_KINDS`
 * @property {number[]} counts - How many of each kind
 * @property {number} correlation - Spearman's over every point; NaN where a change is the same everywhere, or of under three
 * @property {{count: number, correlation: number, share: number}} alikeBoth - The same over those significant in both, and the share of
 *   them that change the same way
 * @property {[number, number]} onlyIn - How many the first tested and the second did not, and the other way
 */

/**
 * A comparison read the other way round: its changes turn sign, what a
 * positive one means changes places, and it is called by the other name.
 *
 * @template {ComparisonWords & {change: Float32Array|Float64Array}} C
 * @param {C} comparison
 * @returns {C}
 */
export function turnedAround(comparison) {
  if (!comparison.directed) throw new ContractError('compare-not-directed', `${comparison.name} has no direction to turn around`);
  const { up, down, contrast: said, turned, within, change } = comparison;
  const contrast = turned ?? `${said}, turned around`;
  return { ...comparison, up: down, down: up, contrast, turned: said, name: comparisonName({ contrast, within }), change: change.map(value => -value) };
}

/**
 * @param {import('./compared-results.js').ComparedResults} compared
 * @param {JoinedComparison} first - Two of its comparisons, turned around or not
 * @param {JoinedComparison} second
 * @param {{maxAdjP: number, minChange: number}} options
 * @returns {ComparedPair}
 */
export function comparedPair(compared, first, second, { maxAdjP, minChange }) {
  const [inFirst, inSecond] = [rowsOf(compared, first), rowsOf(compared, second)];
  const places = [...inFirst.keys()].filter(place => inFirst[place] >= 0 && inSecond[place] >= 0);
  const names = places.map(place => compared.names[place]);
  const [x, adjustedX] = [first.change, first.adjustedP].map(values => Float64Array.from(places, place => values[inFirst[place]]));
  const [y, adjustedY] = [second.change, second.adjustedP].map(values => Float64Array.from(places, place => values[inSecond[place]]));
  const tested = rows => rows.reduce((sum, row) => sum + (row >= 0 ? 1 : 0), 0);
  const passes = (adjusted, change) => adjusted <= maxAdjP && Math.abs(change) >= minChange;
  const counts = PAIR_KINDS.map(() => 0);
  const kind = Uint8Array.from(names, (_, at) => {
    const [one, two] = [passes(adjustedX[at], x[at]), passes(adjustedY[at], y[at])];
    const place = one && two ? (Math.sign(x[at]) === Math.sign(y[at]) ? 0 : 1) : one ? 2 : two ? 3 : 4;
    counts[place] += 1;
    return place;
  });
  const both = [...kind.keys()].filter(at => kind[at] <= 1);
  const spearman = (a, b) => computeCorrelation({ xValues: a, yValues: b, method: 'spearman' }).r;
  return {
    places, names, x, y, adjustedX, adjustedY, kind, counts,
    correlation: spearman(x, y),
    alikeBoth: { count: both.length, correlation: spearman(both.map(at => x[at]), both.map(at => y[at])), share: both.length === 0 ? NaN : counts[0] / both.length },
    onlyIn: [tested(inFirst) - names.length, tested(inSecond) - names.length],
  };
}

/**
 * What two comparisons differ in beside what they compare: each by its name,
 * with how the one and the other has it. What only one of them says is no
 * difference of theirs: another analysis made it.
 *
 * @param {ComparisonWords} first
 * @param {ComparisonWords} second
 * @returns {Array<{what: string, first: string, second: string}>}
 */
export function madeApart(first, second) {
  const measure = first.measure.id === second.measure.id ? [] : [{ what: 'number', first: first.measure.axis, second: second.measure.axis }];
  return [...measure, ...Object.keys(first.told).flatMap(what => (
    second.told[what] === undefined || second.told[what] === first.told[what] ? [] : [{ what, first: first.told[what], second: second.told[what] }]
  ))];
}

/** The categories two sets have in common; null: of any. */
const inBoth = (one, other) => (one === null ? other : other === null ? one : one.filter(name => other.includes(name)));

/** Whether two sets of categories are the same. */
const sameCategories = (one, other) => (one === null || other === null ? one === other : one.length === other.length && one.every(name => other.includes(name)));

/**
 * Whether two comparisons took some of the same cells, which makes their
 * changes alike by itself (one control for both): `yes`, `no`, or `maybe`
 * where their settings do not say. Two kept to other categories of one field
 * share none. Two kept by the same fields, to the same categories of all but
 * one, share the cells of the categories both have of that one: each tested
 * them as a group, so there are some.
 *
 * @param {Pick<ComparisonWords, 'takes'>} first
 * @param {Pick<ComparisonWords, 'takes'>} second
 * @returns {{shared: 'yes'|'no'|'maybe', categories: string[]}} `categories`: those both have, where not every cell of the one is the other's
 */
export function cellsShared({ takes: first }, { takes: second }) {
  if (first === null || second === null) return { shared: 'maybe', categories: [] };
  const met = first.kept.flatMap(one => second.kept.filter(other => other.field === one.field).map(other => ({ one: one.categories, other: other.categories })));
  if (met.some(({ one, other }) => inBoth(one, other)?.length === 0)) return { shared: 'no', categories: [] };
  const byFieldsAlone = [first, second].every(({ kept, pages, visible }) => pages.length === 0 && visible === null && kept.length === met.length);
  const apart = met.filter(({ one, other }) => !sameCategories(one, other));
  if (!byFieldsAlone || met.length === 0 || apart.length > 1) return { shared: 'maybe', categories: [] };
  return { shared: 'yes', categories: apart.length === 0 ? [] : inBoth(apart[0].one, apart[0].other) ?? [] };
}

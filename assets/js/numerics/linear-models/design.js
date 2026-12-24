/**
 * @fileoverview The design of a linear model of samples: a row a unit (a
 * sample, or a sample's part in one group), the intercept, then the columns
 * of each term in the order given, the term tested last. R's
 * `model.matrix(~ covariates + tested)`:
 *
 * - a term of categories (`codes`) has a column for each of its values among
 *   the units but the first, 1 where a unit holds it (treatment coding; the
 *   first value in the codes' order is the one the others are read against);
 * - a term of numbers (`values`) has one column, its numbers less their mean:
 *   the coefficient is the change for one more, and the intercept stays the
 *   mean unit's;
 * - a term every unit holds the same value of has no column.
 *
 * A column that is a combination of those before it says nothing of its own
 * and is left out, by the one rule a design's rank is told by (`limma.js`
 * `designRank`, R's `lm`): the fit, its tested coefficients and its residual
 * degrees of freedom are the same without it. When that happens to a column of
 * the tested term the units cannot answer the question (`estimable` false),
 * and `termsToTakeOut` names what to leave out so that they can.
 *
 * The baseline of a term of categories changes neither the tested contrast of
 * two groups, nor the F of several, nor any other term's fit.
 *
 * Used on the page, before a run is laid out: it allocates what it answers.
 *
 * @module numerics/linear-models/design
 */

import { ContractError } from '../../utils/errors.js';
import { designRank, designRankColumnsAt, designRankLength, designRankMatrixAt, rMean } from './limma.js';

/**
 * @typedef {{codes: ArrayLike<number>}|{values: ArrayLike<number>}} DesignTerm - A category's code, or a finite number, for each unit
 * @typedef {{term: number|null, code: number|null}} DesignColumn - The term a column is of (its place among those given; null: the
 *   intercept) and the category it marks (null: a number's, the intercept's)
 * @typedef {Object} Design
 * @property {Float64Array} matrix - Units × columns, row-major
 * @property {DesignColumn[]} columns
 * @property {number} tested - How many of the last columns are the tested term's
 * @property {boolean} estimable - Every column of the tested term is told apart from the others, and it has one
 */

/** The columns a term has over the units, in order, before any is found to be a combination of others. */
function columnsOfTerm(term, place, units) {
  if ('codes' in term) {
    const values = [...new Set(Array.from({ length: units }, (_, unit) => term.codes[unit]))].sort((a, b) => a - b);
    return values.slice(1).map(code => ({ column: { term: place, code }, at: unit => (term.codes[unit] === code ? 1 : 0) }));
  }
  const values = Float64Array.from({ length: units }, (_, unit) => term.values[unit]);
  if (values.some(value => !Number.isFinite(value))) throw new ContractError('design-number', 'A design\'s number is finite for every unit');
  // Compared as they are: less their mean, equal numbers may leave a rounding error that looks like a column.
  if (values.every(value => value === values[0])) return [];
  const mean = rMean(values, 0, units);
  return [{ column: { term: place, code: null }, at: unit => values[unit] - mean }];
}

/**
 * The design of `units` units on `terms`, the last of them tested.
 *
 * @param {number} units
 * @param {ReadonlyArray<DesignTerm>} terms
 * @returns {Design}
 */
export function designOf(units, terms) {
  if (terms.length === 0) throw new ContractError('design-terms', 'A design tests its last term');
  const all = [{ column: { term: null, code: null }, at: () => 1 }, ...terms.flatMap((term, place) => columnsOfTerm(term, place, units))];
  const work = new Float64Array(designRankLength(units, all.length));
  const written = designRankMatrixAt(0, all.length);
  all.forEach(({ at }, c) => {
    for (let unit = 0; unit < units; unit++) work[written + c * units + unit] = at(unit);
  });
  const rank = designRank(work, 0, units, all.length);
  const kept = Array.from(work.subarray(designRankColumnsAt(0), designRankColumnsAt(0) + rank), c => all[c]);
  const matrix = new Float64Array(units * kept.length);
  for (let unit = 0; unit < units; unit++) kept.forEach(({ at }, c) => { matrix[unit * kept.length + c] = at(unit); });
  const testedIn = list => list.filter(({ column }) => column.term === terms.length - 1).length;
  const tested = testedIn(kept);
  return { matrix, columns: kept.map(({ column }) => column), tested, estimable: tested > 0 && tested === testedIn(all) };
}

/**
 * A design's matrix with one of its columns moved last, where what is tested
 * stands: the fit is the same, and the column is tested by itself against
 * all the others.
 *
 * @param {Float64Array} matrix - Units × columns, row-major
 * @param {number} columns
 * @param {number} column
 * @returns {Float64Array}
 */
export function columnLast(matrix, columns, column) {
  const order = [...Array(columns).keys()].filter(at => at !== column).concat(column);
  return Float64Array.from(matrix, (_, at) => matrix[at - (at % columns) + order[at % columns]]);
}

/**
 * The terms beside the tested one to leave out so that it can be told apart
 * from the rest: each is taken in its turn, and one that would decide the
 * tested term, with those taken before it, is left out.
 *
 * @param {number} units
 * @param {ReadonlyArray<DesignTerm>} terms - The last tested
 * @returns {number[]|null} Their places; null where the tested term cannot be told from the mean alone (one value)
 */
export function termsToTakeOut(units, terms) {
  const tested = terms[terms.length - 1];
  if (!designOf(units, [tested]).estimable) return null;
  const taken = [];
  const out = [];
  for (let place = 0; place < terms.length - 1; place++) {
    if (designOf(units, [...taken, terms[place], tested]).estimable) taken.push(terms[place]);
    else out.push(place);
  }
  return out;
}

/**
 * @fileoverview Do cell-type proportions differ between conditions, or
 * change along a number of the samples?
 *
 * The input is the cell count of every cell type in every unit — a sample
 * (or a sample within a condition) when the data has samples, else a whole
 * condition. With samples, each type is tested across the units of each
 * condition, so the replicates are samples, not cells:
 *
 * - `logit` (default): propeller (Phipson et al. 2022), a linear model of the
 *   logit of each unit's proportions, their variances moderated by what the
 *   cell types share (`share-model.js`): a moderated t of two conditions, a
 *   moderated F of more. The fields adjusted for are terms of the model
 *   (`sample-design.js`).
 * - `clr`: the same model of the centred log-ratio of each unit's counts.
 * - `rank`: the proportions, Wilcoxon rank-sum (as R `wilcox.test`) for two
 *   conditions or Kruskal-Wallis for more; ranks adjust for nothing.
 *
 * The logarithm of a proportion of 0 needs a prior count. propeller adds 0.5
 * to every count, so an empty type reads as 0.5 of 8,000 cells in one sample
 * and as 0.5 of 800 in another, a tenfold change that is the samples' sizes
 * alone, which a type few cells are of is called different for. Here the
 * prior is 0.5 in a unit of the average size and in proportion to its size
 * in the others (as edgeR's `prior.count` of a log-CPM), so equal proportions
 * have equal logarithms whatever the sizes; units of one size have
 * propeller's numbers (measured: 37_decisions_analysis.md).
 *
 * Paired (`paired`: the same samples in several conditions, a donor's liver
 * and bone marrow), each sample with units in two conditions or more is
 * compared with itself and the others are left out: in `logit` and `clr` the
 * sample is a term of the model (propeller's and limma's blocked design), of
 * as many conditions as there are; `rank` takes the Wilcoxon signed-rank test
 * of the proportions of two (as R 4.6's `wilcox.test(paired = TRUE)`: exact
 * below 50 pairs, ties and all, else the normal approximation with tie and
 * continuity corrections).
 *
 * A type is tested over the pairs holding any of its cells (in any of their
 * units): one with none says nothing of how the type changes, and would be
 * read as a donor in whom it does not. Below `MIN_PAIRS_WITH_CELLS` such
 * pairs a type is not tested (`TOO_FEW_PAIRS`): with two, a paired t has one
 * degree of freedom of its own and the signed-rank test cannot reach p < 0.5.
 * It stays in the CLR centre and the proportions' prior (it has cells), out
 * of the tests, of what the types share and of the multiple-testing family.
 * `pairsTested` gives each type's pairs.
 *
 * Whatever the test, its samples are the design's: the units it leaves out (a
 * condition of one sample, no value of a field adjusted for, no pair) are out
 * of the tests and of the means beside them, and `leftOut` names those
 * conditions. Where it has none the types are counted and not tested, and
 * `refusal` says why.
 *
 * Without samples the only replicates are cells, so the tests are
 * descriptive: a χ² test of type × condition, and for each type a 2 × k χ²
 * of that type against the rest (Fisher's exact test for a 2 × 2 table with
 * an expected count below 5; Yates's correction on a 2 × 2 χ², as
 * `scipy.stats.chi2_contingency` and R `chisq.test`): the Detailed view's
 * kernel (`categorical-tests.js`).
 *
 * Of more than two conditions the test says whether any of them differs. With
 * a reference (`reference`: condition 0) each other one is compared with it
 * too, a type at a time (`against`): the moderated t of their difference in
 * the one model of every condition, so all samples say how much samples
 * differ and the fields adjusted for are taken out once (limma's contrasts);
 * the Wilcoxon rank-sum of the two; of cells, the 2 × 2 table of the two.
 *
 * With a number in place of conditions (`number`: each sample's age, a
 * dose), the number is the model's last term and `logit` or `clr` give the
 * moderated t of how much a type's share changes for one more of it, with
 * the line and its interval that model draws (`along`); ranks follow no
 * number. Paired, a unit is a sample's cells at one value of the number, and
 * the number is followed within each sample that has several.
 *
 * p-values are adjusted over the types (Benjamini-Hochberg or Bonferroni),
 * those of each comparison by themselves.
 *
 * A type with no cells in any unit the test reads (a category the scope, a
 * page or a subsample left out; paired, one whose cells are all in units
 * outside the pairs) is not tested: its transformed proportions would
 * depend only on the unit totals, so an absent type would look changed
 * whenever conditions differ in size. It stays out of the CLR centre, the
 * tests and the multiple-testing family (`NO_CELLS`). Nor is a type tested
 * whose share is the same in all the samples a test takes for alike
 * (`NO_VARIATION`: there is no variance to tell a difference from chance by;
 * of ranks, where all are tied and the test has no p), nor one that is every cell there is (`ONLY_TYPE`: its
 * share is 1 everywhere). Each type's `typeTest` is its test or the reason
 * (`isTested`); its statistics are NaN with a reason alone.
 *
 * @module analysis/stats/composition-tests
 */

import { benjaminiHochbergAdjusted, bonferroniAdjusted } from './corrected-p-values.js';
import { rankSumTest, rankVarianceTest, wilcoxonSignedRank } from './group-tests.js';
import { chiSquaredIndependence, fisherExact2x2 } from './categorical-tests.js';
import { exp, log, log2 } from '../../../numerics/det-math.js';
import { columnLast } from '../../../numerics/linear-models/design.js';
import { sampleDesign } from './sample-design.js';
import { fitShares } from './share-model.js';
import { ContractError } from '../../../utils/errors.js';

const COMPOSITION_METHODS = Object.freeze(['logit', 'rank', 'clr']);
const COMPOSITION_CORRECTIONS = Object.freeze(['bh', 'bonferroni']);
/** What is added to each count of a unit of the average size, so that a proportion of 0 has a logarithm: propeller's. */
export const PRIOR_COUNT = 0.5;

/** The adjusted p-value up to which a cell type is said to differ. */
export const ADJUSTED_P_SIGNIFICANT = 0.05;

/** log 2: a natural logarithm over it is one of base 2. */
const LN2 = log(2);
/** The test of a type with no cells in any unit: none, out of the family. */
export const NO_CELLS = 'no cells';
/**
 * The test of a paired type with cells in fewer than `MIN_PAIRS_WITH_CELLS`
 * pairs: none, out of the family.
 */
export const TOO_FEW_PAIRS = 'too few pairs';
/** The pairs (samples in several conditions) holding a type's cells a paired test of it needs. */
export const MIN_PAIRS_WITH_CELLS = 3;
/** The test of a type whose share is the same in all the samples taken for alike: none, out of the family. */
export const NO_VARIATION = 'no variation';
/** The test of a type that is every cell tested: none. */
export const ONLY_TYPE = 'only type';
/** Every type's, where the samples have no test (`refusal`). */
const NO_TEST = 'none';
const REASONS = new Set([NO_CELLS, TOO_FEW_PAIRS, NO_VARIATION, ONLY_TYPE, NO_TEST]);
/** Whether a type was tested: its `typeTest` is a test's name, and no reason there is none. */
export const isTested = typeTest => !REASONS.has(typeTest);

/**
 * Per-unit values of every type for a method.
 *
 * @param {'logit'|'rank'|'clr'} method
 * @param {Uint32Array} counts - `counts[type * unitCount + unit]`
 * @param {number} typeCount
 * @param {number} unitCount
 * @param {Float64Array} totals - Cells per unit, each above 0
 * @param {Uint8Array} present - 1 for a type with cells in some unit; an
 *   absent type is left out of the CLR centre and its values are NaN.
 * @returns {Float64Array} `values[type * unitCount + unit]`
 */
export function transformedProportions(method, counts, typeCount, unitCount, totals, present) {
  const out = new Float64Array(typeCount * unitCount).fill(NaN);
  let presentTypes = 0;
  for (let type = 0; type < typeCount; type++) presentTypes += present[type];
  let cells = 0;
  for (let unit = 0; unit < unitCount; unit++) cells += totals[unit];
  for (let unit = 0; unit < unitCount; unit++) {
    const prior = (PRIOR_COUNT * totals[unit]) / (cells / unitCount);
    let centre = 0;
    if (method === 'clr') {
      for (let type = 0; type < typeCount; type++) if (present[type] === 1) centre += log(counts[type * unitCount + unit] + prior);
      centre /= presentTypes;
    }
    for (let type = 0; type < typeCount; type++) {
      if (present[type] === 0) continue;
      const count = counts[type * unitCount + unit];
      if (method === 'rank') {
        out[type * unitCount + unit] = count / totals[unit];
      } else if (method === 'clr') {
        out[type * unitCount + unit] = log(count + prior) - centre;
      } else {
        const p = (count + prior) / (totals[unit] + prior * presentTypes);
        out[type * unitCount + unit] = log(p / (1 - p));
      }
    }
  }
  return out;
}

function adjust(pValues, correction) {
  if (correction === 'bh') return benjaminiHochbergAdjusted(pValues).adjustedPValues;
  if (correction === 'bonferroni') return bonferroniAdjusted(pValues).adjustedPValues;
  throw Object.assign(new RangeError(`Unknown multiple-testing correction "${correction}"`), { code: 'multiple-testing-correction' });
}

/** How many samples have a unit in two conditions or more: what a paired test compares each with itself. */
export function samplesInSeveral(unitSample) {
  const units = new Map();
  for (const sample of unitSample) units.set(sample, (units.get(sample) ?? 0) + 1);
  return [...units.values()].filter(count => count >= 2).length;
}

/** The names of the tests across samples, by method, then by whether a number is followed, or two conditions are compared or more, each sample with itself or not. */
const TESTS = Object.freeze({
  model: { number: 'Moderated t-test', numberPairs: 'Moderated t-test (paired)', two: 'Moderated t-test', more: 'Moderated F-test', pairs: 'Moderated t-test (paired)', morePaired: 'Moderated F-test (paired)' },
  alone: { number: 't-test', numberPairs: 't-test (paired)', two: 't-test', more: 'F-test', pairs: 't-test (paired)', morePaired: 'F-test (paired)' },
  rank: { two: 'Wilcoxon rank-sum', more: 'Kruskal-Wallis', pairs: 'Wilcoxon signed-rank (paired)' },
});

/** The counts of some of the units, in the order given, with what each holds and which types any of them has. */
function tableOf(counts, typeCount, unitCount, units) {
  const table = new Uint32Array(typeCount * units.length);
  const totals = new Float64Array(units.length);
  const present = new Uint8Array(typeCount);
  for (let type = 0; type < typeCount; type++) {
    for (let k = 0; k < units.length; k++) {
      const count = counts[type * unitCount + units[k]];
      table[type * units.length + k] = count;
      totals[k] += count;
      if (count > 0) present[type] = 1;
    }
  }
  return { counts: table, units, totals, present };
}

/** Every type's mean proportion in each condition, a unit counting as much as another: `[type * conditionCount + condition]`, NaN of a condition with none of them. */
function meanProportions({ counts, units, totals }, typeCount, conditionOfUnit, conditionCount) {
  const means = new Float64Array(typeCount * conditionCount).fill(NaN);
  const held = new Uint32Array(conditionCount);
  for (const unit of units) held[conditionOfUnit[unit]] += 1;
  for (let type = 0; type < typeCount; type++) {
    const sums = new Float64Array(conditionCount);
    units.forEach((unit, k) => { if (totals[k] > 0) sums[conditionOfUnit[unit]] += counts[type * units.length + k] / totals[k]; });
    for (let condition = 0; condition < conditionCount; condition++) {
      if (held[condition] > 0) means[type * conditionCount + condition] = sums[condition] / held[condition];
    }
  }
  return { means, held };
}

/** The samples a test reads and the model of them, or why there is none (`sample-design.js` `sampleDesign`). */
function designOf({ conditionOfUnit, conditionCount, unitSample, number, covariates, paired, reference }) {
  return sampleDesign({
    question: number !== null ? 'number' : conditionCount === 2 ? 'groups' : 'any', number,
    units: { unitGroup: conditionOfUnit, unitSample, firstUnit: Int32Array.of(0, conditionOfUnit.length), groups: [new Array(conditionCount).fill(null)] },
    covariates, paired, reference
  });
}

/** Paired: the places of each sample's units among those tested, its conditions in order. */
function placesOfSamples(units, unitSample, conditionOfUnit) {
  const places = new Map();
  units.forEach((unit, place) => places.set(unitSample[unit], [...(places.get(unitSample[unit]) ?? []), place]));
  return [...places.values()].map(own => own.sort((a, b) => conditionOfUnit[units[a]] - conditionOfUnit[units[b]]));
}

/** No number of any type yet, of what a test finds. */
const noNumbers = typeCount => ({ statistic: new Float64Array(typeCount).fill(NaN), pValue: new Float64Array(typeCount).fill(NaN), difference: new Float64Array(typeCount).fill(NaN) });

/** The tests of a table's types by ranks: of pairs, of two conditions, or of the more that have samples. */
function rankTests({ values, rows, columns, groupOf, compared, conditionCount, pairs }) {
  const of = (type, places) => Array.from(places, place => values[type * columns + place]);
  const inGroup = compared.map(group => groupOf.flatMap((own, place) => (own === group ? [place] : [])));
  return rows.map(type => {
    if (pairs !== null) {
      const taken = pairs.filter(([one]) => Number.isFinite(values[type * columns + one]));
      return wilcoxonSignedRank(of(type, taken.map(([, two]) => two)), of(type, taken.map(([one]) => one)));
    }
    const groups = inGroup.map(places => of(type, places));
    return conditionCount === 2 ? rankSumTest(groups[1], groups[0]) : rankVarianceTest(groups);
  });
}

/**
 * Every type's test across the samples of each condition.
 *
 * @param {Object} input - `testComposition`'s
 * @returns {Pick<CompositionTest, 'test'|'statistic'|'pValue'|'difference'|'typeTest'|'pairs'|'pairsTested'|'leftOut'|'model'|'along'|'refusal'> & {units: number[]|null, against: Compared[]|null}}
 *   `units`: those tested; null with no test
 */
function testSamples({ counts, typeCount, unitCount, conditionOfUnit, conditionCount, unitSample, number, covariates, paired, method, reference }) {
  const answer = {
    ...noNumbers(typeCount), typeTest: new Array(typeCount).fill(NO_CELLS), pairs: null, pairsTested: null, leftOut: [], model: null,
    against: /** @type {Compared[]|null} */ (null), along: /** @type {Along|null} */ (null),
  };
  const { design, refusal } = designOf({ conditionOfUnit, conditionCount, unitSample, number, covariates, paired, reference });
  const units = Array.from(refusal === null ? design.fitUnits : conditionOfUnit.keys());
  const table = tableOf(counts, typeCount, unitCount, units);
  // Of one type every cell is of it: it has no share to compare.
  const alone = table.present.reduce((sum, is) => sum + is, 0) === 1;
  for (let type = 0; type < typeCount; type++) if (table.present[type] === 1) answer.typeTest[type] = refusal !== null ? NO_TEST : alone ? ONLY_TYPE : NO_VARIATION;
  if (refusal !== null) return { ...answer, test: NO_TEST, units: null, refusal };
  const { comparedGroups } = design;
  answer.leftOut = Array.from({ length: conditionCount }, (_, condition) => condition).filter(condition => !comparedGroups.includes(condition));
  const columns = units.length;
  const values = transformedProportions(method, table.counts, typeCount, columns, table.totals, table.present);
  const groupOf = units.map(unit => conditionOfUnit[unit]);
  const pairs = paired ? placesOfSamples(units, unitSample, conditionOfUnit) : null;
  if (pairs !== null) {
    answer.pairs = pairs.length;
    answer.pairsTested = new Int32Array(typeCount);
  }
  const rows = [];
  for (let type = 0; type < typeCount; type++) {
    if (table.present[type] === 0 || alone) continue;
    if (pairs !== null) {
      // Only the pairs holding its cells.
      for (const places of pairs) {
        if (places.some(place => table.counts[type * columns + place] > 0)) answer.pairsTested[type] += 1;
        else for (const place of places) values[type * columns + place] = NaN;
      }
      if (answer.pairsTested[type] < MIN_PAIRS_WITH_CELLS) {
        answer.typeTest[type] = TOO_FEW_PAIRS;
        continue;
      }
    }
    rows.push(type);
  }
  // Each other condition compared with the reference by itself, no type with a test of it yet.
  const others = design.against?.map(condition => ({ condition, ...noNumbers(typeCount), typeTest: [...answer.typeTest] })) ?? null;
  const two = pairs === null ? 'two' : 'pairs';
  const kind = number !== null ? (pairs === null ? 'number' : 'numberPairs') : conditionCount === 2 ? two : pairs === null ? 'more' : 'morePaired';
  let test = TESTS.rank[kind];
  if (method === 'rank') {
    rankTests({ values, rows, columns, groupOf, compared: comparedGroups, conditionCount, pairs }).forEach(({ statistic, pValue }, row) => {
      // Of values that are all one no rank says anything, and there is no p.
      if (Number.isNaN(pValue)) return;
      answer.statistic[rows[row]] = statistic;
      answer.pValue[rows[row]] = pValue;
      answer.typeTest[rows[row]] = test;
    });
    answer.against = others?.map(one => {
      rankTests({ values, rows, columns, groupOf, compared: [0, one.condition], conditionCount: 2, pairs: null }).forEach(({ statistic, pValue }, row) => {
        if (Number.isNaN(pValue)) return;
        one.statistic[rows[row]] = statistic;
        one.pValue[rows[row]] = pValue;
        one.typeTest[rows[row]] = TESTS.rank.two;
      });
      return { ...one, test: TESTS.rank.two };
    }) ?? null;
  } else {
    const { matrix, columns: terms, tested, adjusted, saysNothing, withoutValue } = design;
    const taken = new Float64Array(rows.length * columns);
    rows.forEach((type, row) => taken.set(values.subarray(type * columns, (type + 1) * columns), row * columns));
    const fitOf = (/** @type {Float64Array} */ laidOut, /** @type {number} */ compared) => fitShares({ values: taken, types: rows.length, samples: columns, matrix: laidOut, columns: terms, tested: compared });
    const fit = fitOf(matrix, tested);
    const names = TESTS[fit.shared === null ? 'alone' : 'model'];
    test = names[kind];
    // The design's coefficient is the first condition less the second, and what is told is the second against the first.
    const second = conditionCount === 2 ? -1 : 1;
    rows.forEach((type, row) => {
      answer.statistic[type] = second * fit.statistic[row];
      answer.pValue[type] = fit.pValue[row];
      answer.difference[type] = second * fit.coefficient[row] / LN2;
      // A type has a sample less than the others only for the pairs without its cells: too few are left for the model's terms.
      if (fit.varies[row] === 1) answer.typeTest[type] = Number.isNaN(fit.pValue[row]) ? TOO_FEW_PAIRS : test;
    });
    answer.model = { shared: fit.shared, adjusted, saysNothing, withoutValue, unpaired: number === null ? 0 : design.unpaired, left: columns - terms };
    // The tested columns are the conditions compared but the first, each what it has more than the first.
    answer.against = others?.map((one, at) => {
      const { statistic, pValue, coefficient, varies } = fitOf(columnLast(matrix, terms, terms - tested + at), 1);
      rows.forEach((type, row) => {
        one.statistic[type] = statistic[row];
        one.pValue[type] = pValue[row];
        one.difference[type] = coefficient[row] / LN2;
        if (varies[row] === 1) one.typeTest[type] = Number.isNaN(pValue[row]) ? TOO_FEW_PAIRS : names[two];
      });
      return { ...one, test: names[two] };
    }) ?? null;
    if (number !== null) answer.along = alongOf(number, { units, rows, columns, values, typeCount, line: fit.line });
  }
  return { ...answer, test, units, refusal: null };
}

/** What a test along a number is drawn from: the samples it read, and each type's line (`fitShares`) by its place among the types. */
function alongOf(number, { units, rows, columns, values, typeCount, line }) {
  const ofTypes = (/** @type {Float64Array} */ ofRows) => {
    const all = new Float64Array(typeCount).fill(NaN);
    rows.forEach((type, row) => { all[type] = ofRows[row]; });
    return all;
  };
  /** A type's average is over the samples its test took: paired, those of the pairs holding its cells. */
  const average = type => {
    const of = units.flatMap((unit, place) => (Number.isFinite(values[type * columns + place]) ? [number.ofUnit[unit]] : []));
    return of.reduce((sum, each) => sum + each, 0) / of.length;
  };
  return {
    units: Int32Array.from(units),
    values,
    average: Float64Array.from({ length: typeCount }, (_, type) => average(type)),
    line: { height: ofTypes(line.height), slope: ofTypes(line.slope), heightError: ofTypes(line.heightError), slopeError: ofTypes(line.slopeError), reach: ofTypes(line.reach) },
  };
}

/** A transformed share as it is drawn: a proportion again, from its logit; or a log-ratio in base 2. */
export const shareAlong = (method, value) => (method === 'logit' ? 1 / (1 + exp(-value)) : value / LN2);

/**
 * A type's line over the number and its 95% interval at some of its values,
 * as the test has them: of `logit` in shares of a sample's cells, of `clr`
 * in log2 of the ratio to the types' centre.
 *
 * @param {string} method
 * @param {Along} along
 * @param {number} type
 * @param {ArrayLike<number>} at - Values of the number
 * @returns {{line: number[], low: number[], high: number[]}|null} Null of a type not tested
 */
export function lineAlong(method, { average, line }, type, at) {
  if (!Number.isFinite(line.height[type]) || !Number.isFinite(line.reach[type])) return null;
  const heights = Array.from(at, value => line.height[type] + line.slope[type] * (value - average[type]));
  const wide = Array.from(at, value => line.reach[type] * Math.sqrt(line.heightError[type] ** 2 + ((value - average[type]) * line.slopeError[type]) ** 2));
  return {
    line: heights.map(height => shareAlong(method, height)),
    low: heights.map((height, k) => shareAlong(method, height - wide[k])), high: heights.map((height, k) => shareAlong(method, height + wide[k])),
  };
}

/** Every type of a table of cells by condition against the rest of its cells. */
function testCellsOf(table) {
  const answer = { ...noNumbers(table.length), typeTest: new Array(table.length).fill(NO_CELLS) };
  const conditions = table.length === 0 ? 0 : table[0].length;
  const alone = table.filter(row => row.some(count => count > 0)).length === 1;
  const columnTotals = new Array(conditions).fill(0);
  for (const row of table) row.forEach((value, column) => { columnTotals[column] += value; });
  table.forEach((inType, type) => {
    if (inType.every(count => count === 0)) return;
    if (alone) {
      answer.typeTest[type] = ONLY_TYPE;
      return;
    }
    const rest = columnTotals.map((total, column) => total - inType[column]);
    const pair = chiSquaredIndependence([inType, rest]);
    // A 2 × 2 table with small counts takes Fisher's exact test, whose statistic is the odds ratio.
    if (conditions === 2 && pair.df === 1 && pair.minExpected < 5) {
      const fisher = fisherExact2x2(inType[1], inType[0], rest[1], rest[0]);
      answer.statistic[type] = fisher.oddsRatio;
      answer.pValue[type] = fisher.pValue;
      answer.typeTest[type] = "Fisher's exact";
    } else {
      answer.statistic[type] = pair.statistic;
      answer.pValue[type] = pair.pValue;
      answer.typeTest[type] = 'χ²';
    }
  });
  return answer;
}

/** Every type's test with the cells as the only replicates, one unit a condition, and the χ² of the whole table. */
function testCells({ counts, typeCount, unitCount, conditionOfUnit, conditionCount, reference }) {
  const table = [];
  for (let type = 0; type < typeCount; type++) {
    const row = new Array(conditionCount).fill(0);
    for (let unit = 0; unit < unitCount; unit++) row[conditionOfUnit[unit]] += counts[type * unitCount + unit];
    table.push(row);
  }
  const all = chiSquaredIndependence(table);
  // One type with cells leaves no degree of freedom, and nothing to say of the whole.
  const overall = all.df > 0 ? { statistic: all.statistic, df: all.df, pValue: all.pValue } : null;
  const test = 'χ² (cells as replicates)';
  const against = !reference ? null : Array.from({ length: conditionCount - 1 }, (_, at) => (
    { condition: at + 1, test, ...testCellsOf(table.map(row => [row[0], row[at + 1]])) }));
  return { test, ...testCellsOf(table), overall, against };
}

/**
 * One condition compared with the reference, by itself.
 *
 * @typedef {Object} Compared
 * @property {number} condition
 * @property {string} test
 * @property {string[]} typeTest - The one each type's statistic belongs to, or why it has none (`isTested`)
 * @property {Float64Array} statistic - The condition against the reference
 * @property {Float64Array} pValue
 * @property {Float64Array} difference - As `CompositionTest`'s
 */

/**
 * What the test along a number is drawn from.
 *
 * @typedef {Object} Along
 * @property {Int32Array} units - Those tested, ascending
 * @property {Float64Array} values - `[type * units.length + place]`: each type's transformed share in each of them (natural
 *   logarithms); NaN where its test took none: a type with no cells, or a pair without them
 * @property {Float64Array} average - By type: the number's average over the samples its test took
 * @property {import('./share-model.js').ShareLine} line - Each type's, NaN of one not tested (`lineAlong`)
 */

/**
 * @typedef {Object} CompositionTest
 * @property {string} test - The test of the run; `'none'` with none
 * @property {string[]} typeTest - The one each type's statistic belongs to, or why it has none (`isTested`)
 * @property {Float64Array} meanProportion - `[type * conditionCount + condition]`, over the units tested (all of them with no
 *   test); without samples a condition's cells pooled
 * @property {Float64Array} log2Ratio - The second condition's mean proportion over the first's; NaN with other than two
 * @property {Float64Array} difference - How much more the model finds in the second condition, or for one more of the number,
 *   all it adjusts for taken out: log2 of the odds (`logit`) or of the ratio to the types' centre (`clr`); NaN of any other test
 * @property {Float64Array} statistic - The second condition against the first, as `log2Ratio`: a t over 0, an odds ratio over 1, is more in the second
 * @property {Float64Array} pValue
 * @property {Float64Array} adjustedP - Over the types tested
 * @property {ReadonlyArray<Compared & {log2Ratio: Float64Array, adjustedP: Float64Array}>|null} against - Of more than two conditions with a
 *   reference: each other one tested compared with it. Null of two, whose test is that comparison, and with no reference
 * @property {Uint32Array} unitsPerCondition - The units tested (all of them with no test)
 * @property {number|null} pairs - The samples each compared with itself: those tested, in two conditions or more; null unpaired
 * @property {Int32Array|null} pairsTested - How many of them hold each type's cells, which its test took; null unpaired
 * @property {number[]} leftOut - The conditions left out of a test of several for having one sample
 * @property {{shared: import('./share-model.js').SharedVariance|null, adjusted: string[], saysNothing: string[], withoutValue: number, unpaired: number, left: number}|null} model -
 *   Of `logit` and `clr`: the variance the types share, the fields in the model, those that said nothing the rest does not,
 *   the units with no value of one, those of a sample with one value of the number followed within each, and how many units
 *   the model has more than columns
 * @property {Along|null} along - Of a number: its samples and lines; null of conditions, and with no test
 * @property {import('./sample-design.js').DesignRefusal|null} refusal - Why the samples have no test
 * @property {{statistic: number, df: number, pValue: number}|null} overall - Without samples: the χ² of type × condition
 */

/**
 * Test every cell type.
 *
 * @param {object} input
 * @param {Uint32Array} input.counts - `counts[type * unitCount + unit]`
 * @param {number} input.typeCount
 * @param {number} input.unitCount
 * @param {Int32Array} input.conditionOfUnit - Each unit's condition index.
 * @param {number} input.conditionCount - 2 or more; 1 along a number
 * @param {boolean} input.samples - Whether units are samples (replicates).
 * @param {Int32Array} [input.unitSample] - Each unit's sample; left out, a unit is one
 * @param {{name: string, ofUnit: Float64Array}|null} [input.number] - Follow this number of the samples in place of comparing conditions (`logit`, `clr`)
 * @param {ReadonlyArray<import('./sample-design.js').UnitField>} [input.covariates] - The fields adjusted for (`logit`, `clr`)
 * @param {boolean} [input.paired=false] - Compare each sample with itself
 *   over the conditions it is in, or the values of the number; needs samples, and of ranks two conditions
 * @param {boolean} [input.reference=false] - Condition 0 is the one each other is compared with
 * @param {'logit'|'rank'|'clr'} input.method
 * @param {'bh'|'bonferroni'} input.correction
 * @returns {CompositionTest}
 */
export function testComposition(input) {
  const { counts, typeCount, unitCount, conditionOfUnit, conditionCount, samples, method, correction, number = null, covariates = [], paired = false } = input;
  const unitSample = input.unitSample ?? Int32Array.from({ length: unitCount }, (_, unit) => unit);
  if (paired && (!samples || (method === 'rank' && conditionCount !== 2) || !(input.unitSample instanceof Int32Array) || unitSample.length !== unitCount)) {
    throw Object.assign(new RangeError('A paired composition test needs samples, each unit\'s sample, and of ranks two conditions'), { code: 'composition-paired-samples' });
  }
  if (!COMPOSITION_METHODS.includes(method)) throw Object.assign(new RangeError(`Unknown composition test "${method}"`), { code: 'composition-test-unknown' });
  if (!COMPOSITION_CORRECTIONS.includes(correction)) {
    throw Object.assign(new RangeError(`Unknown multiple-testing correction "${correction}"`), { code: 'multiple-testing-correction' });
  }
  if (number !== null && (!samples || method === 'rank' || !(number.ofUnit instanceof Float64Array) || number.ofUnit.length !== unitCount)) {
    throw Object.assign(new RangeError('A number is followed over the samples, by the linear model: it needs each sample\'s value'), { code: 'composition-number' });
  }
  if (covariates.length > 0 && (!samples || method === 'rank')) {
    throw Object.assign(new RangeError('Only the linear model of samples adjusts for fields'), { code: 'composition-covariates' });
  }
  if (!(counts instanceof Uint32Array) || counts.length !== typeCount * unitCount) {
    throw new ContractError('composition-counts', 'Composition counts must be a Uint32Array of types × units');
  }
  if (!(conditionOfUnit instanceof Int32Array) || conditionOfUnit.length !== unitCount || conditionCount < (number === null ? 2 : 1)) {
    throw new ContractError('composition-conditions', 'Composition needs the condition of every unit, of two or more, or a number');
  }
  // Of two conditions the one test is the comparison with the first.
  const of = { counts, typeCount, unitCount, conditionOfUnit, conditionCount, reference: input.reference === true && conditionCount > 2 };
  const { units, against, ...tested } = samples
    ? { overall: null, ...testSamples({ ...of, unitSample, number, covariates, paired, method }) }
    : { units: null, pairs: null, pairsTested: null, leftOut: [], model: null, along: null, refusal: null, ...testCells(of) };
  // The means beside a test are of the units it reads: paired, a donor with cells in one condition only would turn
  // their ratio toward that condition against what the test finds (measured: 37_decisions_analysis.md).
  const { means, held } = meanProportions(tableOf(counts, typeCount, unitCount, units ?? Array.from(conditionOfUnit.keys())), typeCount, conditionOfUnit, conditionCount);
  /** Each type's mean proportion in a condition over the first's. */
  const overFirst = condition => Float64Array.from({ length: typeCount }, (_, type) => log2(means[type * conditionCount + condition] / means[type * conditionCount]));
  return {
    ...tested,
    meanProportion: means,
    log2Ratio: conditionCount === 2 ? overFirst(1) : new Float64Array(typeCount).fill(NaN),
    adjustedP: adjust(tested.pValue, correction),
    against: against === null ? null : against.map(one => ({ ...one, log2Ratio: overFirst(one.condition), adjustedP: adjust(one.pValue, correction) })),
    unitsPerCondition: held
  };
}

/**
 * Each condition the test compared with another by itself, and that other:
 * with a reference, every other one; of two conditions, the second with the
 * first. None of more without a reference, or with no test.
 *
 * @param {Pick<CompositionTest, 'against'|'statistic'|'pValue'|'adjustedP'|'log2Ratio'|'difference'|'typeTest'|'test'>} test
 * @param {number} conditionCount
 * @returns {ReadonlyArray<Compared & {log2Ratio: Float64Array, adjustedP: Float64Array}>}
 */
export function comparisonsOf(test, conditionCount) {
  if (test.against !== null) return test.against;
  const { statistic, pValue, adjustedP, log2Ratio, difference, typeTest } = test;
  return conditionCount === 2 ? [{ condition: 1, test: test.test, typeTest, statistic, pValue, adjustedP, log2Ratio, difference }] : [];
}

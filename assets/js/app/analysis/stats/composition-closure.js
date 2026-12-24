/**
 * @fileoverview Which cell types a test of shares calls only because another
 * type changed.
 *
 * The shares of a sample sum to one: where the cells of one type become many
 * more, the share of every other falls though none of their cells left, and
 * a test of shares calls them. The shares among the other cells do not hold
 * that type at all, so the same test over them tells the two apart: a type
 * that still differs there changed beside the others, one that no longer
 * does was moved by the type left out.
 *
 * The type left out is the one of those called that explains the rest: once
 * it is gone, the shares of the others change least. A second is left out
 * where that explains more (one type rises as another falls); never a third:
 * with each one gone fewer cells are compared, and what is left says less of
 * the sample. How often this speaks where it should and where it should not
 * is in developer doc 37, `analysis-composition-one-type-moves-the-rest`.
 *
 * Pure (importable in Node).
 *
 * @module analysis/stats/composition-closure
 */

import { log2 } from '../../../numerics/det-math.js';
import { ADJUSTED_P_SIGNIFICANT, comparisonsOf, testComposition } from './composition-tests.js';

/**
 * How much of its change a type keeps at most, among the cells without the
 * first type that moved, then without the second, for the change to be told
 * as theirs. Fewer cells and types are left after the second, so chance alone
 * hides more there, and it asks for more.
 */
const KEEPS = Object.freeze([0.75, 0.5]);

/** The most types left out for having moved the others: a result without as many or fewer is that answer, and is not asked again. */
export const MOST_MOVERS = KEEPS.length;

/**
 * What one comparison calls because of other types.
 *
 * @typedef {Object} Moved
 * @property {number} condition - The condition compared with the first (`comparisonsOf`); 0 along a number
 * @property {Array<{type: number, rises: boolean}>} movers - The types that moved the others, the strongest first
 * @property {number[]} moved - The types called that no longer are among the other cells, in the order of the types
 */

/** @param {{adjustedP: Float64Array}} test @param {number} type */
const isCalled = ({ adjustedP }, type) => adjustedP[type] <= ADJUSTED_P_SIGNIFICANT;

/** How much a type changes, as the test reads it: what the model finds, or of ranks the ratio of the means. */
const changeOf = ({ difference, log2Ratio }, type) => (Number.isFinite(difference[type]) ? difference[type] : log2Ratio[type]);

/** A test's comparisons: of a number the one along it, whose numbers are the test's own. */
const comparisons = (test, { number = null, conditionCount }) => (number === null ? comparisonsOf(test, conditionCount) : [{ ...test, condition: 0 }]);

/** The counts of some of the types alone, tested the same way: each choice of them once, as it answers every comparison. */
function testsAmong(input) {
  const { counts, unitCount } = input;
  /** @type {Map<string, ReturnType<typeof testComposition>>} */
  const made = new Map();
  return (/** @type {number[]} */ kept) => {
    const key = kept.join();
    const known = made.get(key);
    if (known !== undefined) return known;
    const among = new Uint32Array(kept.length * unitCount);
    kept.forEach((type, row) => among.set(counts.subarray(type * unitCount, (type + 1) * unitCount), row * unitCount));
    const test = testComposition({ ...input, counts: among, typeCount: kept.length });
    made.set(key, test);
    return test;
  };
}

/**
 * How the share of each type changes in a comparison, and how much those of
 * the others would by leaving a type out: log2, of the means of two
 * conditions; along a number, for one more of it at the mean share, worked
 * out from the model's change.
 */
function sharesChange(input, test, one) {
  const { conditionCount, typeCount, method, number = null } = input;
  const mean = (type, condition) => test.meanProportion[type * conditionCount + condition];
  if (number === null) {
    return { of: type => one.log2Ratio[type], without: type => log2((1 - mean(type, 0)) / (1 - mean(type, one.condition))) };
  }
  // The shares sum to one, so their changes weighed by the shares sum to nothing: that places the types' centre (`clr`).
  let centre = 0;
  for (let type = 0; type < typeCount; type++) if (Number.isFinite(one.difference[type])) centre += mean(type, 0) * one.difference[type];
  const of = type => (method === 'logit' ? (1 - mean(type, 0)) * one.difference[type] : one.difference[type] - centre);
  return { of, without: type => (mean(type, 0) * of(type)) / (1 - mean(type, 0)) };
}

/** Of the types called, the one without which the shares of the others change least. */
function moverOf(input, test, one, called) {
  const { of, without } = sharesChange(input, test, one);
  let mover = called[0];
  let least = Infinity;
  for (const type of called) {
    const by = without(type);
    let left = 0;
    for (let other = 0; other < input.typeCount; other++) {
      const change = of(other);
      if (other !== type && Number.isFinite(change)) left += Math.abs(change + by);
    }
    if (left < least) [mover, least] = [type, left];
  }
  return mover;
}

/**
 * The types each comparison calls because another type changed, with that
 * type. Empty where none is, and of a test that says nothing of samples: of
 * cells as replicates, whose p-values are not to be read, or one of any
 * difference among several conditions, which has no change to follow.
 *
 * @param {Parameters<typeof testComposition>[0]} input - What was tested
 * @param {ReturnType<typeof testComposition>} test - What it said
 * @returns {Moved[]}
 */
export function movedByOthers(input, test) {
  if (!input.samples || test.refusal !== null) return [];
  const testAmong = testsAmong(input);
  return comparisons(test, input).flatMap((one) => {
    const called = Array.from({ length: input.typeCount }, (_, type) => type).filter(type => isCalled(one, type));
    /** @type {Moved|null} */
    let found = null;
    const movers = [];
    let kept = Array.from({ length: input.typeCount }, (_, type) => type);
    let [now, compared, still] = [test, one, called];
    // Two types left are each other's share: there is nothing to tell apart in fewer.
    while (called.length > 1 && still.length > 0 && movers.length < KEEPS.length && kept.length > 2) {
      const at = moverOf({ ...input, typeCount: kept.length }, now, compared, still);
      const keeps = KEEPS[movers.length];
      movers.push({ type: kept[at], rises: changeOf(compared, at) > 0 });
      kept = kept.filter((_, place) => place !== at);
      now = testAmong(kept);
      const again = comparisons(now, input).find(({ condition }) => condition === one.condition);
      if (again === undefined) break;
      compared = again;
      still = kept.flatMap((_, place) => (isCalled(again, place) ? [place] : []));
      const moved = kept.filter((type, place) => isCalled(one, type) && !isCalled(again, place)
        && Math.abs(changeOf(again, place)) <= keeps * Math.abs(changeOf(one, type)));
      if (moved.length > (found?.moved.length ?? 0)) found = { condition: one.condition, movers: [...movers], moved };
    }
    return found === null ? [] : [found];
  });
}

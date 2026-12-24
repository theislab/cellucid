/**
 * @fileoverview The median of the values a walk over a space tree's order
 * left with the workers that made them (`./space-tree.js` `walkParts`), as
 * a program's calls.
 *
 * Selecting it in one array takes every value to one worker, which then
 * works while the others wait. Here each unit counts its own values, and the
 * plan narrows where the middle lies: a call tells the values from `least`
 * to `most` apart by `DIGIT_BITS` of their 64 bits, from the first in which
 * those two differ, and answers of each digit how many values have it and
 * the least and the greatest of them. A double of 0 or more is ordered as
 * its bits are, so the digit that holds the middle holds nothing else
 * between those two, which are the next call's. A call settles its digit of
 * every value left, so `MEDIAN_CALLS` calls settle all 64 bits; it is done
 * as soon as one value is left, however often it stands. The two middle
 * values are the ones a sort would put there, whatever the workers.
 *
 * A program spreads `medianPhases` into its phases, `medianWork` into its
 * work and `MEDIAN_RATES` into its rates, and its plan delegates
 * `yield* walkMedian(placed)` once the values are made.
 *
 * @module numerics/programs/walk-median
 */

import { highWord, lowWord } from '../det-math.js';
import { walkFirst, walkUnitsOf } from './space-tree.js';

/** The bits of a value one call tells apart, and the digits they make. */
const DIGIT_BITS = 7;
const DIGITS = 2 ** DIGIT_BITS;

/** What a call says of a digit: its values, the least and the greatest of them. */
const FACTS = 3;

/** The most calls a median takes. */
const MEDIAN_CALLS = Math.ceil(64 / DIGIT_BITS);

/** How often a median reads each value, nearly always: the bits in which values of one kind differ settle in as many calls. */
const READINGS = 5;

/** The lowest bit of the digit that tells the values from `least` to `most`, two unlike ones, apart. */
function digitFrom(least, most) {
  const high = highWord(least) ^ highWord(most);
  const first = high !== 0 ? 63 - Math.clz32(high) : 31 - Math.clz32(lowWord(least) ^ lowWord(most));
  return Math.max(0, first - DIGIT_BITS + 1);
}

/** The digit of `x` whose lowest bit is `from`. */
function digitOf(x, from) {
  if (from >= 32) return (highWord(x) >>> (from - 32)) & (DIGITS - 1);
  const low = lowWord(x) >>> from;
  return (from + DIGIT_BITS <= 32 ? low : low | (highWord(x) << (32 - from))) & (DIGITS - 1);
}

/**
 * The call a median is found by. Values below 0 (−0 is one), infinite ones
 * and those that are no number are not counted.
 *
 * @param {{values: string, width?: (S: Record<string, number>) => number}} of - Owned state of f64 (`walkParts`), and
 *   how many values a position has (1 unless said; 0 in a run that finds no median)
 */
export function medianPhases({ values, width = () => 1 }) {
  return {
    // The digits of a range of the order's values. a is the positions in the tree, the least and the greatest value looked at.
    digits: {
      units: S => (width(S) === 0 ? 1 : walkUnitsOf(S.treeRows)),
      scratch: [],
      owns: [values],
      sends: () => 0,
      writes: () => {},
      partial: FACTS * DIGITS,
      merged: FACTS * DIGITS,
      run(c, u, a) {
        const { part } = c;
        const each = c.v[values];
        const wide = width(c.S);
        const base = c.from[values];
        const least = a[1];
        const most = a[2];
        const from = digitFrom(least, most);
        // Whether a value's leading bits lie between theirs, asked by one comparison that falls out the same way nearly
        // every time: below `least` or not would be a guess for half of the values. None below 0 and none that is not
        // finite passes it.
        const high = highWord(least);
        const span = highWord(most) - high;
        for (let at = walkFirst(a[0], u) * wide - base, end = walkFirst(a[0], u + 1) * wide - base; at < end; at++) {
          const value = each[at];
          if ((highWord(value) - high) >>> 0 > span || value < least || value > most) continue;
          const of = FACTS * digitOf(value, from);
          if (part[of]++ === 0) {
            part[of + 1] = value;
            part[of + 2] = value;
          } else if (value < part[of + 1]) part[of + 1] = value;
          else if (value > part[of + 2]) part[of + 2] = value;
        }
      },
      merge(parts, units, out) {
        for (let u = 0; u < units; u++) {
          for (let of = 0; of < FACTS * DIGITS; of += FACTS) {
            const at = u * FACTS * DIGITS + of;
            if (parts[at] === 0) continue;
            if (out[of] === 0 || parts[at + 1] < out[of + 1]) out[of + 1] = parts[at + 1];
            if (out[of] === 0 || parts[at + 2] > out[of + 2]) out[of + 2] = parts[at + 2];
            out[of] += parts[at];
          }
        }
      },
    },
  };
}

/**
 * The calls of one median, delegated by a plan.
 *
 * @param {number} placed - The positions in the tree
 * @returns {Generator<Array<string|number>, {count: number, lower: number, upper: number}, Float64Array>} The values
 *   counted, and the two in the middle, one value where they are an odd number (their mean is the median); NaN of none
 */
export function* walkMedian(placed) {
  let least = 0;
  let most = Number.MAX_VALUE;
  let count = 0;
  // The places of the two middle values among those from `least` to `most`, once they are counted.
  let lower = -1;
  let upper = -1;
  for (;;) {
    const digits = yield ['digits', placed, least, most];
    if (lower < 0) {
      for (let of = 0; of < digits.length; of += FACTS) count += digits[of];
      if (count === 0) return { count, lower: NaN, upper: NaN };
      lower = Math.floor((count - 1) / 2);
      upper = Math.floor(count / 2);
    }
    let of = 0;
    for (; lower >= digits[of]; of += FACTS) {
      lower -= digits[of];
      upper -= digits[of];
    }
    if (upper >= digits[of]) {
      // The lower middle is the greatest of its digit, the upper the least of the next that has a value.
      const last = digits[of + 2];
      do of += FACTS; while (digits[of] === 0);
      return { count, lower: last, upper: digits[of + 1] };
    }
    least = digits[of + 1];
    most = digits[of + 2];
    if (least === most) return { count, lower: least, upper: least };
  }
}

/**
 * What the median of `values` values costs.
 *
 * @param {number} values - None: the run finds none
 * @returns {Array<{phase: string, count: number, calls: number}>}
 */
export const medianWork = values => [{ phase: 'digits', count: READINGS * values, calls: values > 0 ? MEDIAN_CALLS : 0 }];

/** Nanoseconds one worker takes a value read. */
export const MEDIAN_RATES = Object.freeze({ shared: Object.freeze({ digits: 5 }), handed: Object.freeze({ digits: 6 }) });

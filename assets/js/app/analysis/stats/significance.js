/**
 * @fileoverview The stars a p-value is given, one rule for every table, plot
 * and key: a p at a limit has its stars, as R's `symnum` gives them.
 *
 * Pure (importable in Node).
 *
 * @module analysis/stats/significance
 */

/** From the fewest stars: the most a p-value may be for them. */
export const LEVELS = Object.freeze([
  Object.freeze({ stars: '*', most: 0.05 }),
  Object.freeze({ stars: '**', most: 0.01 }),
  Object.freeze({ stars: '***', most: 0.001 }),
]);

/**
 * @param {number} pValue
 * @returns {string} '' for a p-value above them all, and for none
 */
export const starsOf = pValue => LEVELS.filter(({ most }) => pValue <= most).at(-1)?.stars ?? '';

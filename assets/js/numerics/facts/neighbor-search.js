/**
 * @fileoverview What the program `../programs/neighbor-search.js` and the page's
 * start both read: the start holds it without the program.
 *
 * @module numerics/facts/neighbor-search
 */

/**
 * The recall the rule's parameters are held to, against the exact search:
 * the mean and the 1st percentile over the sampled cells.
 */
export const RECALL_BAR = Object.freeze({ mean: 0.95, firstPercentile: 0.8 });

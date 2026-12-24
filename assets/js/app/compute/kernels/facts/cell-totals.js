/**
 * @fileoverview What a recipe says of the cells' totals it divides by, read
 * by the kernels that normalize (`../cell-totals.js`) and by the words and
 * forms of their methods. It imports no program, so the page's start holds
 * it without the engine.
 *
 * @module app/compute/kernels/facts/cell-totals
 */

/** Each cell's proteins divided by its own `g`, and by nothing else. */
const CLR_TARGET_SUM = 1;

/**
 * Whether the values are the centered log ratio of proteins.
 *
 * @param {{totals?: any}} params - A recipe's, or of a step's outcome, which names the source alone (`methods/index.js` `recipeOutcome`)
 */
export const readsClr = ({ totals }) => (totals?.source ?? totals) === 'clr';

/** What a recipe's values are scaled to; undefined where they are not normalized. */
export const targetSumOf = params => (readsClr(params) ? CLR_TARGET_SUM : params.target_sum);

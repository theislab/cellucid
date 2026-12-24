/**
 * @fileoverview Each cell's total as the kernels that normalize counts share it: what a recipe records of it, whether a
 * step of the run makes it, that step, and the target the values are scaled to.
 *
 * Where it comes from is the plan's to say (`resolve.js`, `shape.totals`):
 * - `stored`: an obs field, by its key, read beside the matrix;
 * - `summed`: the matrix's genes, summed in a pass before the one that reads the values;
 * - either with `refused`: the obs fields named like a total that are not these cells', which a result says beside it;
 * - `clr`: of a matrix of proteins, what each cell's centered log ratio divides by, made by that same pass. The values
 *   are then `ln(1 + x / g)`: normalized and log1p like any other, `g` in the place of the total and the target 1, so
 *   the programs that read normalized values read them. A recipe names no target of them: none was chosen.
 *
 * @module app/compute/kernels/cell-totals
 */

import { MATRIX_TOTALS } from '../../../numerics/programs/matrix-totals.js';

/** @typedef {{source: string, key?: string, refused?: ReadonlyArray<import('../../../data/library-sizes.js').RefusedTotals>}} CellTotals */

/**
 * What a recipe of normalized values records of them: the target, and where the cells' totals come from.
 *
 * @param {{target_sum?: number, totals?: CellTotals}} shape - Of values that are normalized, it has both
 * @returns {{target_sum?: number, totals: CellTotals}}
 */
export function totalsRecipe({ target_sum, totals }) {
  const { source, key, refused = [] } = /** @type {CellTotals} */ (totals);
  if (source === 'clr') return { totals: { source } };
  return { target_sum, totals: { source, ...(source === 'stored' ? { key } : {}), ...(refused.length === 0 ? {} : { refused: refused.map(each => ({ ...each })) }) } };
}

/** Whether a step of the run makes the cells' totals before the values are read. */
export const totalsMade = totals => totals?.source === 'summed' || totals?.source === 'clr';

/**
 * The step that makes each cell's total over every gene of the matrix.
 *
 * @param {{source: string}} totals - The recipe's
 * @param {number} [genes] - The genes of the selection its genes' totals are of too; 0: none
 */
export function totalsStep(totals, genes = 0) {
  return {
    program: MATRIX_TOTALS, params: totals.source === 'clr' ? { clr: true } : {}, inputLengths: { genes }, links: {},
    streams: { X: { matrix: 'matrix', order: 'scopeRow' } },
  };
}

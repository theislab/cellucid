/**
 * @fileoverview Order statistics of a result's values, selected on an
 * analysis worker (`COMPUTE_ORDER_STATISTICS`), never on the page's thread:
 * a median or a quantile of every cell of a large dataset is a selection
 * over its whole column, which at a million cells and more outlasts a frame.
 * The diagnostics' tables take them (`diagnostics.js`), and a run's summary
 * the medians its kernel names (`mediansOf`, `run.js`).
 *
 * @module app/compute/order-statistics
 */

import { getComputeManager } from '../analysis/operations/compute-manager.js';
import { OperationType } from '../analysis/operations/operations.js';
import { quantileLinear } from '../../numerics/order-stats.js';

/** The finite values among `values` at the rows `keep` takes (every row when null), as float64. */
export function finiteOf(values, keep = null) {
  const out = new Float64Array(values.length);
  let n = 0;
  for (let i = 0; i < values.length; i++) {
    if ((keep === null || keep(i)) && Number.isFinite(values[i])) out[n++] = values[i];
  }
  return out.subarray(0, n);
}

/**
 * The median of the finite values among `values`, selected on an analysis
 * worker, the finite ones picked out there too (`COMPUTE_MEDIAN`: two order
 * statistics averaged in that order for an even count, as numpy's and
 * `numerics/order-stats.js` `medianInPlace` take it); NaN for none.
 * `values` is given away: it is moved to the worker.
 *
 * @param {Float32Array|Float64Array} values
 * @param {AbortSignal|null} signal
 */
export async function medianOf(values, signal) {
  const { median } = await getComputeManager().execute(OperationType.COMPUTE_MEDIAN, { values }, { transfer: true, signal });
  return median;
}

/**
 * The medians a kernel's summary takes of what its run read (its
 * `medians`, `methods/define-method.js`): of each named read the run holds,
 * the median of its finite values (numpy's `nanmedian` of a column that
 * holds no infinity), NaN for none, each selected on an analysis worker.
 * The reads are kept: each is copied whole for its worker.
 *
 * @param {ReadonlyArray<string>} names
 * @param {Record<string, Float32Array|Float64Array>} read
 * @param {AbortSignal|null} signal
 * @returns {Promise<Record<string, number>>}
 */
export async function mediansOf(names, read, signal) {
  const held = names.filter(name => read[name] !== undefined);
  // A copy each (one move of its bytes), handed to the worker: the read stays the run's, for its elements.
  const medians = await Promise.all(held.map(name => medianOf(read[name].slice(), signal)));
  return Object.fromEntries(held.map((name, at) => [name, medians[at]]));
}

/**
 * Quantiles of finite values by numpy's linear rule (`order-stats.js`
 * `quantileLinear`, the one rule), their two order statistics each selected
 * on an analysis worker. `values` is given away: it is moved to the worker.
 *
 * @param {Float64Array} values
 * @param {ReadonlyArray<number>} probabilities - Each in [0, 1]
 * @param {AbortSignal|null} signal
 * @returns {Promise<number[]>} NaN each for no values
 */
export async function quantilesOf(values, probabilities, signal) {
  const count = values.length;
  if (count === 0) return probabilities.map(() => NaN);
  // The two neighbours of each quantile's place in the order, asked once each.
  const wanted = new Set();
  for (const p of probabilities) {
    const at = Math.floor((count - 1) * p);
    wanted.add(at);
    if (at + 1 < count) wanted.add(at + 1);
  }
  const positions = [...wanted].sort((a, b) => a - b);
  const { selected } = await getComputeManager().execute(OperationType.COMPUTE_ORDER_STATISTICS, { values, positions }, { transfer: true, signal });
  // The order statistics stand at their places: the rule reads only the two it interpolates between.
  const sorted = Object.fromEntries(positions.map((position, at) => [position, selected[at]]));
  return probabilities.map(p => quantileLinear(/** @type {ArrayLike<number>} */ (/** @type {unknown} */ ({ ...sorted, length: count })), count, p));
}

/**
 * @fileoverview The median of the finite values of a column, as a worker is
 * asked for it: what a table says of a group, and what a kernel's summary
 * takes of what its run read (`medians`, `compute/methods/define-method.js`).
 *
 * Pure (importable in Node and in a worker). The code fingerprint of a
 * method whose summary takes one covers this module
 * (`scripts/kept-code-fingerprints.mjs`).
 *
 * @module analysis/operations/finite-median
 */

import { finiteNumbers } from '../shared/number-utils.js';
import { selectSorted } from './math-utils.js';

/**
 * The median of the finite values among `values`, which may hold any
 * (numpy's `nanmedian` of values with no infinity among them): two order
 * statistics averaged in that order for an even count, as
 * `numerics/order-stats.js` `medianInPlace` takes it; NaN for none.
 *
 * @param {ArrayLike<number>} values
 * @returns {number}
 */
export function finiteMedian(values) {
  const finite = finiteNumbers(values);
  const count = finite.length;
  if (count === 0) return NaN;
  const middle = count >>> 1;
  const selected = selectSorted(finite, count % 2 === 0 ? [middle - 1, middle] : [middle]);
  return count % 2 === 0 ? (selected[0] + selected[1]) / 2 : selected[0];
}

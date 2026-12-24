/**
 * @fileoverview What Gene signature compares its groups by: each score at a
 * group's cells, and the statistics of them.
 *
 * Pure (importable in Node). The code fingerprint of Gene signature covers
 * this module (`scripts/kept-code-fingerprints.mjs`).
 *
 * @module analysis/stats/signature-statistics
 */

import { ContractError } from '../../../utils/errors.js';

/**
 * A score of every open cell, at a group's cells, in their order.
 *
 * @param {ArrayLike<number>} scores
 * @param {Uint32Array} cells - Ascending
 * @param {string} name - The group's, as an error names it
 * @param {() => (Promise<void>|undefined)} pause - As `basicStatistics` takes it
 * @returns {Promise<Float32Array>}
 */
export async function scoresAtCells(scores, cells, name, pause) {
  const out = new Float32Array(cells.length);
  for (let at = 0; at < cells.length; at++) {
    if ((at & 0xffff) === 0) {
      const pending = pause();
      if (pending !== undefined) await pending;
    }
    const cell = cells[at];
    if (cell >= scores.length) throw Object.assign(new RangeError(`Cell ${cell} of ${name} is not an open cell`), { code: 'signature-cell-outside' });
    out[at] = scores[cell];
  }
  return out;
}

/**
 * Exact basic statistics of scores: Welford mean and population standard
 * deviation, minimum, maximum and median of the finite scores.
 *
 * @param {ArrayLike<number>} values
 * @param {() => (Promise<void>|undefined)} pause - Asked between slices of the pass: what to wait for, undefined to go on
 * @param {(finite: Float32Array|Float64Array, positions: number[]) => (number[]|Promise<number[]>)} select -
 *   The values at positions of the ascending order (`math-utils.js` `selectSorted`), here or on a worker
 */
export async function basicStatistics(values, pause, select) {
  if (!values || !Number.isSafeInteger(values.length) || values.length < 0) {
    throw new ContractError('signature-values', 'Signature statistics require an array-like value collection');
  }
  let count = 0;
  let meanVal = 0;
  let m2 = 0;
  let min = Infinity;
  let max = -Infinity;

  // The finite values at their own width: a Float32 score array is copied
  // as Float32 (half the bytes, and the order statistics read its bits
  // directly).
  const finiteValues = values instanceof Float32Array
    ? new Float32Array(values.length)
    : new Float64Array(values.length);

  for (let i = 0; i < values.length; i++) {
    if ((i & 0xffff) === 0) {
      const pending = pause();
      if (pending !== undefined) await pending;
    }
    const x = values[i];
    if (!Number.isFinite(x)) continue;

    count++;

    // Welford online mean/variance
    const delta = x - meanVal;
    meanVal += delta / count;
    const delta2 = x - meanVal;
    m2 += delta * delta2;

    if (x < min) min = x;
    if (x > max) max = x;

    finiteValues[count - 1] = x;
  }

  if (count === 0) {
    return { count: 0, mean: NaN, median: NaN, min: NaN, max: NaN, std: NaN };
  }

  const variance = m2 / count;
  if (variance < 0) {
    throw Object.assign(new RangeError('Signature variance cannot be negative'), { code: 'signature-variance' });
  }
  const stdVal = Math.sqrt(variance);

  // The median is two positions of the ascending order.
  const mid = Math.floor(count / 2);
  const positions = [mid > 0 ? mid - 1 : 0, mid];
  const finite = finiteValues.subarray(0, count);
  const [lowerMid, upperMid] = await select(finite, positions);
  const medianVal = count % 2 === 0
    ? (lowerMid + upperMid) / 2
    : upperMid;

  return {
    count,
    mean: meanVal,
    median: medianVal,
    min,
    max,
    std: stdVal
  };
}

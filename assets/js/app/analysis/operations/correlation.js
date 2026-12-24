/**
 * @fileoverview The correlation of two variables over a page's cells: their
 * values paired by cell, then Pearson's or Spearman's coefficient with its
 * p-value and the regression line.
 *
 * Pure (importable in Node and in a worker). The code fingerprint of
 * Correlation covers this module (`scripts/kept-code-fingerprints.mjs`).
 *
 * @module analysis/operations/correlation
 */

import {
  computeRanks,
  isValidNumber,
  pairedCentredMoments,
  pearsonCorrelation,
  pearsonFromCentredMoments
} from './math-utils.js';
import { tTwoSidedP } from '../../../numerics/special.js';
import { isFiniteNumber } from '../../utils/number-utils.js';
import { ContractError } from '../../../utils/errors.js';

/**
 * Two variables' values of a page paired by cell: the cells where both are
 * finite, as arrays of their own (they can be transferred to a worker without
 * pulling on the data layer's buffers), each of float32 numbers where they
 * are its values exactly, else of 64-bit ones: a rounded count is another
 * number, and ties with others in the ranks. They are what is computed and
 * what is drawn.
 *
 * Every pass walks every paired cell, so the passes hand the event loop back
 * between slices of a large page (`pause`).
 *
 * @param {ArrayLike<number>} indicesA
 * @param {ArrayLike<number>} valuesA
 * @param {ArrayLike<number>} indicesB
 * @param {ArrayLike<number>} valuesB
 * @param {() => (Promise<void>|undefined)} pause - Asked between slices: what to wait for, undefined to go on
 * @param {{ colorIndices?: ArrayLike<number>, colorValues?: ArrayLike<unknown>, colorCategories?: string[], colorMissingCode?: number }} [options]
 * @returns {Promise<{ xAligned: Float32Array|Float64Array, yAligned: Float32Array|Float64Array, colorAligned: Array|null }>}
 */
export async function alignedPairs(indicesA, valuesA, indicesB, valuesB, pause, options = {}) {
  let steps = 0;
  if (!options || typeof options !== 'object' || Array.isArray(options)) {
    throw new ContractError('correlation-alignment-options', 'Correlation alignment options must be an object');
  }
  const requireAlignedPayload = async (indices, values, owner) => {
    if (
      indices === null ||
      indices === undefined ||
      values === null ||
      values === undefined ||
      !Number.isSafeInteger(indices.length) ||
      !Number.isSafeInteger(values.length) ||
      indices.length !== values.length
    ) {
      throw new ContractError('correlation-variable-data',
        `${owner} indices and values must be equal-length array-like collections`
      );
    }
    let previous = -1;
    for (let index = 0; index < indices.length; index++) {
      if ((++steps & 0xfffff) === 0) {
        const pending = pause();
        if (pending !== undefined) await pending;
      }
      const cellIndex = indices[index];
      if (
        !Number.isSafeInteger(cellIndex) ||
        cellIndex < 0 ||
        cellIndex <= previous
      ) {
        throw new ContractError('correlation-cell-order',
          `${owner} cell indices must be sorted unique non-negative integers`
        );
      }
      previous = cellIndex;
    }
  };
  await requireAlignedPayload(indicesA, valuesA, 'varX');
  await requireAlignedPayload(indicesB, valuesB, 'varY');

  const { colorIndices, colorValues, colorCategories, colorMissingCode } = options;
  if (
    colorCategories !== undefined &&
    (!Array.isArray(colorCategories) || !Number.isSafeInteger(colorMissingCode))
  ) {
    throw new ContractError('correlation-color-categories', 'Categorical correlation colors need their categories and missing code');
  }
  const hasColor =
    colorIndices !== undefined || colorValues !== undefined;
  if (hasColor) {
    await requireAlignedPayload(colorIndices, colorValues, 'colorBy');
    if (colorIndices.length === 0) {
      throw Object.assign(new RangeError(
        'Requested correlation color data cannot be empty'
      ), { code: 'correlation-color-empty' });
    }
  }

  // Every index list is sorted and unique (checked above), so the color of
  // a paired cell is found by advancing a third cursor through the color
  // indices alongside the merge — no per-cell lookup table.
  let colorCursor = 0;

  const lenA = indicesA.length;
  const lenB = indicesB.length;

  // First pass: count paired finite values (merge-join on sorted indices).
  let i = 0;
  let j = 0;
  let count = 0;
  // Whether 32 bits would round a value: asked of values that are no float32 numbers already.
  const xMay = !(valuesA instanceof Float32Array);
  const yMay = !(valuesB instanceof Float32Array);
  let xRounds = false;
  let yRounds = false;

  while (i < lenA && j < lenB) {
    if ((++steps & 0xfffff) === 0) {
      const pending = pause();
      if (pending !== undefined) await pending;
    }
    const idxA = indicesA[i];
    const idxB = indicesB[j];

    if (idxA === idxB) {
      const x = valuesA[i];
      const y = valuesB[j];
      if (isFiniteNumber(x) && isFiniteNumber(y)) {
        count++;
        if (xMay && Math.fround(x) !== x) xRounds = true;
        if (yMay && Math.fround(y) !== y) yRounds = true;
      }
      i++;
      j++;
    } else if (idxA < idxB) {
      i++;
    } else {
      j++;
    }
  }

  const xAligned = new (xRounds ? Float64Array : Float32Array)(count);
  const yAligned = new (yRounds ? Float64Array : Float32Array)(count);
  const colorAligned = hasColor ? new Array(count) : null;

  // Second pass: fill.
  i = 0;
  j = 0;
  let k = 0;

  while (i < lenA && j < lenB) {
    if ((++steps & 0xfffff) === 0) {
      const pending = pause();
      if (pending !== undefined) await pending;
    }
    const idxA = indicesA[i];
    const idxB = indicesB[j];

    if (idxA === idxB) {
      const x = valuesA[i];
      const y = valuesB[j];
      if (isFiniteNumber(x) && isFiniteNumber(y)) {
        xAligned[k] = x;
        yAligned[k] = y;
        if (hasColor) {
          while (
            colorCursor < colorIndices.length &&
            colorIndices[colorCursor] < idxA
          ) {
            colorCursor++;
          }
          if (
            colorCursor === colorIndices.length ||
            colorIndices[colorCursor] !== idxA
          ) {
            throw Object.assign(new RangeError(
              `Correlation color data is missing cell index ${idxA}`
            ), { code: 'correlation-color-cell-missing' });
          }
          const color = colorValues[colorCursor];
          colorAligned[k] = colorCategories === undefined
            ? color
            : (color === colorMissingCode ? null : colorCategories[color]);
        }
        k++;
      }
      i++;
      j++;
    } else if (idxA < idxB) {
      i++;
    } else {
      j++;
    }
  }

  return { xAligned, yAligned, colorAligned };
}

/**
 * Compute correlation coefficients (Pearson or Spearman).
 *
 * @param {Object} payload
 * @param {number[]} payload.xValues - X values
 * @param {number[]} payload.yValues - Y values
 * @param {string} [payload.method='pearson'] - 'pearson' or 'spearman'
 * @returns {Object} Correlation result with r, rSquared, pValue, n, method, slope, intercept;
 *   `constant` ('x', 'y' or 'both') when a variable is constant in these
 *   cells, and r, rSquared and pValue are then NaN (undefined)
 */
export function computeCorrelation(payload) {
  const { xValues, yValues, method = 'pearson' } = payload;

  const len = Math.min(xValues?.length || 0, yValues?.length || 0);
  if (len === 0) {
    return { r: NaN, pValue: NaN, n: 0, method };
  }

  // Centered two-pass moments over the finite pairs: one-pass sums cancel to a
  // negative variance for a constant non-dyadic variable (r = NaN) and lose
  // every digit under a large offset.
  const moments = pairedCentredMoments(xValues, yValues);
  const { n } = moments;

  if (n < 3) {
    return { r: NaN, pValue: NaN, n, method };
  }

  // Linear regression for trend line (y = slope*x + intercept). A constant X
  // has no defined slope; the flat line through mean(Y) is drawn instead.
  const slope = moments.sxx > 0 ? moments.sxy / moments.sxx : 0;
  const intercept = moments.meanY - slope * moments.meanX;

  // A variable constant in these cells (a gene expressed in none of them)
  // has no correlation to report: undefined, said as such, never r = 0.
  const constant = !(moments.sxx > 0) && !(moments.syy > 0)
    ? 'both'
    : !(moments.sxx > 0) ? 'x' : !(moments.syy > 0) ? 'y' : null;
  if (constant !== null) {
    return { r: NaN, rSquared: NaN, pValue: NaN, n, method, slope, intercept, constant };
  }

  let r;
  if (method === 'spearman') {
    // For Spearman we need ranks; avoid allocating per-pair objects.
    if (n === len) {
      // Fast path: all pairs valid, rank inputs directly.
      r = pearsonCorrelation(computeRanks(xValues), computeRanks(yValues));
    } else {
      // Compact to valid-only arrays, then rank: in doubles, so values wider
      // than float32 (integers past 2^24, a float64 field) keep every
      // distinction and gain no tie the all-finite path would not have.
      const xValid = new Float64Array(n);
      const yValid = new Float64Array(n);
      let k = 0;
      for (let i = 0; i < len; i++) {
        const x = xValues[i];
        const y = yValues[i];
        if (!isValidNumber(x) || !isValidNumber(y)) continue;
        xValid[k] = x;
        yValid[k] = y;
        k++;
      }
      r = pearsonCorrelation(computeRanks(xValid), computeRanks(yValid));
    }
  } else {
    r = pearsonFromCentredMoments(moments);
  }
  if (!Number.isFinite(r)) {
    throw Object.assign(new RangeError('Correlation coefficient must be finite.'), { code: 'correlation-not-finite' });
  }

  // Two-sided p-value from the Student t distribution. |r| = 1 is a perfect
  // fit whose t is infinite and whose p-value is exactly 0.
  const rSquared = r * r;
  const denomT = 1 - rSquared;
  const pValue = denomT <= 0
    ? 0
    : tTwoSidedP(r * Math.sqrt((n - 2) / denomT), n - 2);

  return {
    r,
    rSquared,
    pValue,
    n,
    method,
    slope,
    intercept
  };
}

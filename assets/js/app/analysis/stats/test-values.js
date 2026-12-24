/**
 * @fileoverview The values a statistical test is handed: checked to be
 * numbers, and the finite ones of them (a missing value is no observation).
 *
 * Pure (importable in Node and in a worker).
 *
 * @module analysis/stats/test-values
 */

import { isFiniteNumber } from '../../utils/number-utils.js';
import { ContractError } from '../../../utils/errors.js';

/** `values` when it is a numeric array or typed array of numbers only; throws naming `label` otherwise. */
export function requireNumericArrayLike(values, label) {
  const isTypedArray = ArrayBuffer.isView(values) && !(values instanceof DataView);
  const supported = Array.isArray(values) || isTypedArray;
  if (!supported || !Number.isSafeInteger(values.length)) {
    throw new ContractError('stats-numeric-array', `${label} must be an Array or TypedArray`);
  }
  if (isTypedArray) {
    // A numeric TypedArray cannot hold a hole or a non-number: every index in
    // [0, length) reads back a number by construction. The two views that do
    // not are the BigInt ones, which read back `bigint`, so they are the only
    // case that still has to be rejected — and rejecting them by constructor
    // is exactly as strict as scanning every element, at O(1) instead of O(n).
    // This matters: the scan would run twice per group on every gene of a
    // differential-expression run.
    if (values instanceof BigInt64Array || values instanceof BigUint64Array) {
      throw new ContractError('stats-numeric-values', `${label} must contain a numeric value at every index`);
    }
    return values;
  }
  for (let index = 0; index < values.length; index++) {
    if (
      !Object.hasOwn(values, index)
      || typeof values[index] !== 'number'
    ) {
      throw new ContractError('stats-numeric-values', `${label} must contain a numeric value at every index`);
    }
  }
  return values;
}

/**
 * Return the original ArrayLike when every value is finite, otherwise a
 * finite-only Array. Avoiding an unconditional copy matters for large pages.
 */
export function finiteValues(values, label = 'Statistical values') {
  requireNumericArrayLike(values, label);

  let filtered = null;
  for (let index = 0; index < values.length; index++) {
    const value = values[index];
    if (isFiniteNumber(value)) {
      if (filtered) filtered.push(value);
    } else if (!filtered) {
      filtered = [];
      for (let prior = 0; prior < index; prior++) filtered.push(values[prior]);
    }
  }
  return filtered ?? values;
}

/** `value` when it is a probability; throws naming `label` otherwise. */
export function requireProbability(value, label) {
  if (!Number.isFinite(value) || value < 0 || value > 1) {
    throw new ContractError('stats-probability', `${label} must be finite and between 0 and 1`);
  }
  return value;
}

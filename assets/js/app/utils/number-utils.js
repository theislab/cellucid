/**
 * @fileoverview Number Utilities - finite-safe helpers and range operations.
 *
 * This module is the canonical import surface for number helpers across the
 * browser-side codebase (app + analysis). Keep it dependency-free so it can be
 * safely imported from any layer without creating circular dependencies.
 *
 * @module utils/number-utils
 */

import { ContractError } from '../../utils/errors.js';

/**
 * Check if value is a finite number (not NaN, not Infinity).
 * @param {*} value
 * @returns {boolean}
 */
export function isFiniteNumber(value) {
  return typeof value === 'number' && Number.isFinite(value);
}

/**
 * A finite number, or null: a value as JSON carries it, which has no NaN.
 * @param {unknown} value
 * @returns {number|null}
 */
export const finiteOrNull = value => (isFiniteNumber(value) ? value : null);

/**
 * Clamp a value between min and max (inclusive).
 * @param {number} value
 * @param {number} min
 * @param {number} max
 * @returns {number}
 */
export function clamp(value, min, max) {
  return Math.max(min, Math.min(max, value));
}

const EXACT_DECIMAL_PATTERN = /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?$/;

/**
 * Parse one exact finite decimal string and require the declared closed range.
 *
 * @param {unknown} value
 * @param {number} min
 * @param {number} max
 * @param {string} label
 * @returns {number}
 */
export function parseFiniteNumberInRange(value, min, max, label) {
  if (
    typeof label !== 'string'
    || label.length === 0
    || label !== label.trim()
  ) {
    throw new ContractError('number-input-label', 'Numeric input label must be exact non-empty text.');
  }
  if (!isFiniteNumber(min) || !isFiniteNumber(max) || min > max) {
    throw new ContractError('number-input-range', `${label} range must contain exact finite ordered bounds.`);
  }
  if (
    typeof value !== 'string'
    || value.length === 0
    || value !== value.trim()
    || !EXACT_DECIMAL_PATTERN.test(value)
  ) {
    throw new ContractError('number-input-decimal', `${label} must be one exact finite decimal string.`);
  }
  const parsed = Number(value);
  if (!isFiniteNumber(parsed)) {
    throw new ContractError('number-input-decimal', `${label} must be one exact finite decimal string.`);
  }
  if (parsed < min || parsed > max) {
    throw Object.assign(new RangeError(`${label} must be between ${min} and ${max}.`), { code: 'number-input-outside' });
  }
  return parsed;
}

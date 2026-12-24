/**
 * What the velocity overlay's modules share: the checks of the numbers,
 * switches and view ids they are given, how the failures of several
 * deletions are gathered and thrown as one, and the color a target is
 * cleared to.
 *
 * @module rendering/overlays/velocity/velocity-contracts
 */

import { ContractError } from '../../../utils/errors.js';

export const TRANSPARENT_BLACK = new Float32Array([0, 0, 0, 0]);

export function requireNumber(value, key, min, max, integer = false) {
  if (
    typeof value !== 'number' ||
    !Number.isFinite(value) ||
    (integer && !Number.isInteger(value))
  ) {
    const numberKind = integer ? 'integer number' : 'number';
    throw new ContractError('velocity-number-kind', `VelocityOverlay ${key} must be an exact ${numberKind}.`);
  }
  if (value < min || value > max) {
    throw Object.assign(new RangeError(
      `VelocityOverlay ${key} must be between ${min} and ${max}; received ${value}.`
    ), { code: 'velocity-number-range' });
  }
  return value;
}

export function appendFailure(failures, error) {
  if (failures === null) return [error];
  failures.push(error);
  return failures;
}

export function throwCollectedFailures(code, failures, message) {
  if (failures === null) return;
  if (failures.length === 1) throw failures[0];
  throw Object.assign(new AggregateError(failures, message), { code });
}

export function requirePositiveSafeInteger(value, key) {
  if (!Number.isSafeInteger(value) || value <= 0) {
    throw Object.assign(new RangeError(
      `VelocityOverlay ${key} must be a positive safe integer.`
    ), { code: 'velocity-positive-integer' });
  }
  return value;
}

export function requireBoolean(value, key) {
  if (typeof value !== 'boolean') {
    throw new ContractError('exact-boolean', `VelocityOverlay ${key} must be an exact boolean.`);
  }
  return value;
}

export function requireViewId(value) {
  if (typeof value !== 'string' || value.length === 0) {
    throw new ContractError('velocity-view-id', 'VelocityOverlay viewId must be a non-empty string.');
  }
  return value;
}

/**
 * @fileoverview Who a run belongs to: whether its request is still the one
 * asked for (`isCurrent`), and what ends its work at once when it is not
 * (`registerInvalidationCleanup`).
 *
 * @module analysis/shared/request-ownership
 */

import { ContractError } from '../../../utils/errors.js';

/**
 * @param {unknown} value
 * @param {string} label - The run, as an error names it
 * @returns {() => boolean} Always current where none is given
 */
export function requireCurrentPredicate(value, label) {
  if (value === undefined) return () => true;
  if (typeof value !== 'function') {
    throw new ContractError('analysis-request-current', `${label} isCurrent must be a function when provided`);
  }
  return value;
}

/**
 * @param {{isCurrent?: () => boolean, registerInvalidationCleanup?: (cleanup: () => void) => void}} options
 * @param {string} label - The run, as an error names it
 */
export function resolveRequestOwnership(options, label) {
  const currentPredicate = options.isCurrent;
  const isCurrent = requireCurrentPredicate(currentPredicate, label);
  const registerInvalidationCleanup = options.registerInvalidationCleanup;
  if (
    registerInvalidationCleanup !== undefined &&
    typeof registerInvalidationCleanup !== 'function'
  ) {
    throw new ContractError('analysis-request-cleanup',
      `${label} registerInvalidationCleanup must be a function when provided`
    );
  }
  if (
    currentPredicate !== undefined &&
    registerInvalidationCleanup === undefined
  ) {
    throw new ContractError('analysis-request-cleanup',
      `${label} requires registerInvalidationCleanup with isCurrent`
    );
  }
  return { isCurrent, registerInvalidationCleanup };
}

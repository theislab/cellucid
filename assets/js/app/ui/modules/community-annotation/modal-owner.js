/**
 * Exact cross-module owner for the single primary community-annotation modal.
 *
 * A close callback remains the owner until it either releases itself after a
 * successful teardown or a later claimant successfully invokes it. If teardown
 * throws, the failed owner stays published so a second modal cannot overlap it.
 */

import { ContractError } from '../../../../utils/errors.js';

/** @type {((options?: object) => void)|null} */
let activeClose = null;

function assertClose(close) {
  if (typeof close !== 'function') {
    throw new ContractError('annotation-modal-close',
      'Community annotation modal close owner must be a function'
    );
  }
  return close;
}

/**
 * Claim the primary modal slot.
 *
 * @param {(options?: object) => void} close
 * @returns {() => boolean} identity-bound release callback
 */
export function claimCommunityAnnotationModal(close) {
  const exactClose = assertClose(close);
  const previous = activeClose;
  if (previous !== null && previous !== exactClose) {
    previous();
    if (activeClose !== null) {
      throw Object.assign(new Error(
        'Previous community annotation modal close returned without ' +
        'releasing its exact owner'
      ), { code: 'annotation-modal-not-released' });
    }
  }
  activeClose = exactClose;
  return () => releaseCommunityAnnotationModal(exactClose);
}

/**
 * Release only when `close` is still the exact published owner.
 *
 * @param {(options?: object) => void} close
 * @returns {boolean}
 */
export function releaseCommunityAnnotationModal(close) {
  const exactClose = assertClose(close);
  if (activeClose !== exactClose) return false;
  activeClose = null;
  return true;
}

/**
 * @fileoverview Event-driven highlight UI/viewer synchronization.
 *
 * @module ui/modules/highlight/selection-sync
 */

import {
  requireCallback,
  requireLodChangeEvent,
  requireMethods,
} from './exact-contract.js';
import { requireExactKeys } from '../../../../utils/exact-record.js';
import { throwCombined } from '../../../../utils/errors.js';

/**
 * @param {object} options
 * @param {import('../../../state/core/data-state.js').DataState} options.state
 * @param {object} options.viewer
 * @param {() => void} options.renderHighlightSummary
 * @param {() => void} options.renderHighlightPages
 */
export function initHighlightSelectionSync(options) {
  requireExactKeys(
    options,
    [
      'state',
      'viewer',
      'renderHighlightSummary',
      'renderHighlightPages'
    ],
    'Highlight selection synchronization options'
  );
  const {
    state,
    viewer,
    renderHighlightSummary,
    renderHighlightPages
  } = options;
  requireMethods(
    state,
    'Highlight synchronization state',
    ['getActiveViewId', 'getHighlightedGroups', 'on']
  );
  requireMethods(
    viewer,
    'Highlight synchronization viewer',
    ['onLodChanged']
  );
  requireCallback(renderHighlightSummary, 'Highlight summary renderer');
  requireCallback(renderHighlightPages, 'Highlight pages renderer');

  let destroyed = false;
  const unsubscribeHighlightChanged = state.on(
    'highlight:changed',
    () => {
      if (destroyed) return;
      if (!(state.highlightArray instanceof Uint8Array)) {
        throw new TypeError(
          'Highlight state must publish a Uint8Array highlightArray.'
        );
      }
      renderHighlightSummary();
      renderHighlightPages();
    }
  );
  requireCallback(
    unsubscribeHighlightChanged,
    'Highlight change unsubscribe'
  );

  const unsubscribePageChanged = state.on('page:changed', () => {
    if (destroyed) return;
    renderHighlightPages();
    renderHighlightSummary();
  });
  requireCallback(unsubscribePageChanged, 'Highlight page unsubscribe');

  // Another embedding places other cells, so the summary's visible count moves with it.
  const unsubscribeRepresentationChanged = state.on('view:representation-changed', ({ viewId }) => {
    if (destroyed || viewId !== state.getActiveViewId()) return;
    renderHighlightSummary();
  });
  requireCallback(unsubscribeRepresentationChanged, 'Highlight representation unsubscribe');

  const unsubscribeLodChanged = viewer.onLodChanged(event => {
    if (destroyed) return;
    requireLodChangeEvent(event);
    if (event.viewId !== state.getActiveViewId()) return;
    const groups = state.getHighlightedGroups();
    if (!Array.isArray(groups)) {
      throw new TypeError('Highlighted groups must be an array.');
    }
    if (groups.length > 0) renderHighlightSummary();
  });
  requireCallback(unsubscribeLodChanged, 'Highlight LOD unsubscribe');

  return {
    destroy: () => {
      if (destroyed) return;
      destroyed = true;
      const failures = [];
      for (const unsubscribe of [
        unsubscribeHighlightChanged,
        unsubscribePageChanged,
        unsubscribeRepresentationChanged,
        unsubscribeLodChanged
      ]) {
        try {
          unsubscribe();
        } catch (error) {
          failures.push(error);
        }
      }
      throwCombined(failures, 'Highlight synchronization failed to release every subscription.');
    }
  };
}

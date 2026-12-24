/**
 * @fileoverview Highlight selection UI wiring.
 *
 * Encapsulates the highlight mode toolbelt (annotation/lasso/box/proximity/knn),
 * highlight page tabs, the switch that tints the other cells while a page
 * highlights some (`viewer.setHighlightTint`; a setting the settings domain
 * saves and `setting.set` sets), and selection preview plumbing with the viewer, and
 * provides the highlight actions (`highlight/highlight-actions.js`) while it
 * is up: every change to highlight pages and groups is one of them.
 *
 * @module ui/modules/highlight-controls
 */

import { initHighlightPagesUI } from './highlight/highlight-pages-ui.js';
import { initHighlightSelectionTools } from './highlight/highlight-selection-tools.js';
import { initHighlightSummaryUI } from './highlight/highlight-summary-ui.js';
import { provideHighlightActions } from './highlight/highlight-actions.js';
import { annotationFieldKindForPane } from './highlight/annotation-cells.js';
import { viewerNeedsUiRetirement } from '../core/viewer-lifecycle.js';
import {
  requireDomElement,
  requireViewerHostSource,
  requireMethods,
  requireModeButtons,
  SELECT_MODE_DOM_KEYS,
  pickSelectModeDom,
} from './highlight/exact-contract.js';
import { requireExactKeys } from '../../../utils/exact-record.js';
import { throwCombined } from '../../../utils/errors.js';

const REQUIRED_STATE_METHODS = Object.freeze([
  'getActiveField',
  'getHighlightPages',
  'getActivePage',
  'getActivePageId',
  'getHighlightedCellCountForPage',
  'combineHighlightPages',
  'switchToPage',
  'renameHighlightPage',
  'deleteHighlightPage',
  'setHighlightPageColor',
  'createHighlightPage',
  'ensureHighlightPage',
  'getHighlightedGroups',
  'getHighlightedCellCount',
  'getTotalHighlightedCellCount',
  'toggleHighlightEnabled',
  'removeHighlightGroup',
  'clearHighlightPage',
  'clearHighlightsOnAllPages',
  'clearPreviewHighlight',
  'setPreviewHighlightFromIndices',
  'addHighlightDirect',
  'addHighlightFromCategory',
  'addHighlightFromRange',
  'ensureFieldLoaded',
  'ensureVarFieldLoaded',
  'getFields',
  'getVarFields',
  'getCellIndicesForCategory',
  'getCellIndicesForRange',
  'getFieldForView',
  'getActiveViewId',
  'on'
]);

const REQUIRED_VIEWER_METHODS = Object.freeze([
  'setViewFieldKindSource',
  'getViewTransparency',
  'setSelectionStepCallback',
  'setSelectionPreviewCallback',
  'restoreUnifiedState',
  'confirmAnnotationSelection',
  'cancelAnnotationSelection',
  'getUnifiedSelectionState',
  'cancelUnifiedSelection',
  'setLassoEnabled',
  'setLassoShape',
  'setLassoCallback',
  'setLassoPreviewCallback',
  'setLassoStepCallback',
  'restoreLassoState',
  'confirmLassoSelection',
  'cancelLassoSelection',
  'setProximityEnabled',
  'setProximityCallback',
  'setProximityStepCallback',
  'setProximityPreviewCallback',
  'restoreProximityState',
  'confirmProximitySelection',
  'cancelProximitySelection',
  'setKnnEnabled',
  'setKnnCallback',
  'setKnnStepCallback',
  'setKnnPreviewCallback',
  'restoreKnnState',
  'confirmKnnSelection',
  'cancelKnnSelection',
  'updateHighlight',
  'setHighlightTint',
  'onLodChanged'
]);

export function initHighlightControls(options) {
  requireExactKeys(
    options,
    ['state', 'viewer', 'dom', 'viewerHostSource'],
    'Highlight controls options'
  );
  const { state, viewer, dom, viewerHostSource } = options;
  requireMethods(state, 'Highlight state', REQUIRED_STATE_METHODS);
  requireMethods(viewer, 'Highlight viewer', REQUIRED_VIEWER_METHODS);
  requireViewerHostSource(viewerHostSource);
  requireExactKeys(
    dom,
    [
      'countEls',
      'groupsEl',
      'clearButtons',
      'pagesTabsEl',
      'addPageBtn',
      'modeButtons',
      'modeDescription',
      'tintCheckbox',
      ...SELECT_MODE_DOM_KEYS
    ],
    'Highlight DOM'
  );
  const {
    groupsEl: highlightedGroupsEl,
    pagesTabsEl: highlightPagesTabsEl,
    addPageBtn: addHighlightPageBtn,
    modeButtons: highlightModeButtons,
    modeDescription: highlightModeDescription,
    tintCheckbox
  } = dom;
  requireDomElement(
    highlightedGroupsEl,
    'Highlighted groups element',
    ['appendChild']
  );
  requireDomElement(
    highlightPagesTabsEl,
    'Highlight pages tabs element',
    ['appendChild', 'querySelectorAll']
  );
  requireDomElement(
    addHighlightPageBtn,
    'Add highlight page button',
    ['addEventListener']
  );
  requireModeButtons(highlightModeButtons);
  requireDomElement(
    tintCheckbox,
    'Tint the other cells checkbox',
    ['addEventListener', 'removeEventListener']
  );
  requireDomElement(
    highlightModeDescription,
    'Highlight mode description element'
  );
  requireDomElement(
    highlightModeDescription.parentElement,
    'Highlight mode description parent',
    ['appendChild']
  );

  const summaryUi = initHighlightSummaryUI({
    state,
    dom: {
      countEls: dom.countEls,
      groupsEl: highlightedGroupsEl,
      clearButtons: dom.clearButtons
    }
  });

  const pagesUi = initHighlightPagesUI({
    state,
    dom: {
      pagesTabsEl: highlightPagesTabsEl,
      addPageBtn: addHighlightPageBtn
    }
  });

  const { renderHighlightSummary } = summaryUi;
  const { renderHighlightPages } = pagesUi;
  const selectionTools = initHighlightSelectionTools({
    state,
    viewer,
    viewerHostSource,
    dom: {
      modeButtons: highlightModeButtons,
      modeDescription: highlightModeDescription,
      ...pickSelectModeDom(dom)
    },
    renderHighlightSummary,
    renderHighlightPages
  });

  // Provided once every part of the panel stands (a part that fails to start
  // leaves nothing provided); its controls dispatch them from here on.
  const removeHighlightActions = provideHighlightActions({ state });

  let destructionPromise = null;

  // Whether an annotation press can start, and which cursor the armed tool
  // shows, is a question about the pane under the pointer: in a grid every
  // pane may be colored by a different field, or by none, and a selection
  // gesture never moves focus. The renderer therefore reads each pane's field
  // kind from the state at the moment it needs it. There is nothing to
  // publish when a field changes — by any path: the field selector, a
  // dataset's default state, Load State, a viewer host command — and no cached
  // kind that could disagree with the panel's invitation.
  viewer.setViewFieldKindSource(
    viewId => annotationFieldKindForPane(state, viewId)
  );

  // The switch as it stands (a restored session sets it and fires its
  // change), drawn by the viewer from now on.
  const publishTint = () => viewer.setHighlightTint(tintCheckbox.checked === true);
  tintCheckbox.addEventListener('change', publishTint);
  publishTint();

  function destroy() {
    if (destructionPromise !== null) return destructionPromise;
    const failures = [];
    const pending = [];
    for (const operation of [
      () => {
        // A retired panel must not keep the viewer reading a state it no
        // longer owns.
        if (viewerNeedsUiRetirement(viewer)) {
          viewer.setViewFieldKindSource(() => 'none');
        }
      },
      () => tintCheckbox.removeEventListener('change', publishTint),
      () => selectionTools.destroy(),
      () => pagesUi.destroy(),
      () => summaryUi.destroy(),
      () => removeHighlightActions()
    ]) {
      try {
        const result = operation();
        if (
          result !== null
          && typeof result === 'object'
          && typeof result.then === 'function'
        ) {
          pending.push(result);
        }
      } catch (error) {
        failures.push(error);
      }
    }
    destructionPromise = Promise.allSettled(pending).then(outcomes => {
      for (const outcome of outcomes) {
        if (outcome.status === 'rejected') failures.push(outcome.reason);
      }
      throwCombined(failures, 'Highlight controls failed to release every owned resource.');
    });
    return destructionPromise;
  }

  return {
    renderHighlightSummary,
    renderHighlightPages,
    // The selection tools follow the live view's positions (`ui-coordinator.js` `publishPositions`).
    setPositions: positions => selectionTools.modeUi.setPositions(positions),
    destroy
  };
}

/**
 * @fileoverview Highlight summary UI renderer.
 *
 * Renders the list of highlight groups and the highlighted cell count, and
 * turns its interactions (enable/disable, remove, clear the page) into
 * highlight actions (`highlight-actions.js`) naming the page and the group.
 *
 * The count and Clear appear on two surfaces, the Highlighting panel and the
 * selection bar over the plot; both are drawn and handled here, so the bar's
 * Clear is the panel's Clear and nothing else.
 *
 * @module ui/modules/highlight/highlight-summary-ui
 */

import {
  requireDomElement,
  requireHighlightGroup,
  requireMethods,
  requireSafeInteger,
} from './exact-contract.js';
import {
  restoreListItemFocus,
  syncListItems
} from '../../components/controls.js';
import { formatCount, formatCountOf } from '../../../../utils/format-units.js';
import { requireExactKeys } from '../../../../utils/exact-record.js';
import { writeText } from '../../../utils/dom-utils.js';
import { dispatchFromControl } from '../../../actions/control-dispatch.js';
import { namedCellCount } from '../../../state/domains/cell-positions.js';

function requireDomElementList(elements, label, methods = []) {
  if (!Array.isArray(elements) || elements.length === 0) {
    throw new TypeError(`${label}s must be a nonempty array.`);
  }
  return elements.map(element => requireDomElement(element, label, methods));
}

/**
 * @param {object} options
 * @param {import('../../../state/core/data-state.js').DataState} options.state
 * @param {object} [options.dom]
 * @param {HTMLElement[]} options.dom.countEls every highlighted-count line
 * @param {HTMLElement} options.dom.groupsEl
 * @param {HTMLButtonElement[]} options.dom.clearButtons every Clear button
 */
export function initHighlightSummaryUI(options) {
  requireExactKeys(
    options,
    ['state', 'dom'],
    'Highlight summary UI options'
  );
  const { state, dom } = options;
  requireMethods(
    state,
    'Highlight summary state',
    [
      'getActivePage',
      'getHighlightedCellCount',
      'getHighlightedGroups',
      'getTotalHighlightedCellCount'
    ]
  );
  requireExactKeys(
    dom,
    ['countEls', 'groupsEl', 'clearButtons'],
    'Highlight summary DOM'
  );
  const highlightCountEls = requireDomElementList(
    dom.countEls,
    'Highlight count element'
  );
  const highlightedGroupsEl = requireDomElement(
    dom.groupsEl,
    'Highlighted groups element',
    ['addEventListener', 'contains', 'replaceChildren']
  );
  const clearButtons = requireDomElementList(
    dom.clearButtons,
    'Clear highlights button',
    ['addEventListener']
  );
  const documentOwner = globalThis.document;
  requireMethods(
    documentOwner,
    'Highlight summary document',
    ['createElement']
  );
  const lifecycleController = new AbortController();
  let destroyed = false;

  function listen(target, eventName, listener) {
    target.addEventListener(eventName, (...args) => {
      if (destroyed) return;
      listener(...args);
    }, { signal: lifecycleController.signal });
  }

  function act(type, params, failure) {
    return dispatchFromControl(type, params, { failure, category: 'highlight' });
  }

  /** The shown page's name and the label of its group `id`, or null once gone. */
  function namesOf(id) {
    const page = state.getActivePage();
    if (page === null) return null;
    const group = page.highlightedGroups.find(candidate => candidate.id === id);
    return group === undefined ? null : { page: page.name, group: group.label };
  }

  // Validating a group walks every one of its cells, and the summary is
  // redrawn on every visibility frame and every level-of-detail change while
  // the camera moves. A group object is validated once per dataset size; a
  // new or replaced group is validated when it first appears.
  const validatedGroups = new WeakMap();
  function requireGroupOnce(group) {
    if (
      group !== null
      && typeof group === 'object'
      && validatedGroups.get(group) === state.pointCount
    ) {
      return;
    }
    requireHighlightGroup(group, 'Highlight group', state.pointCount);
    validatedGroups.set(group, state.pointCount);
  }

  /** The cells a group names, the closed ones among them. */
  function namedCells(group) {
    return namedCellCount(state.cellIdentity, group.cellIndices);
  }

  function rowGroupId(target) {
    const item = target !== null && typeof target === 'object' && typeof target.closest === 'function'
      ? target.closest('.list-item')
      : null;
    if (item === null || !highlightedGroupsEl.contains(item)) return null;
    const id = item.dataset.highlightId;
    if (typeof id !== 'string' || id.length === 0) {
      throw new TypeError('Highlighted group row requires its highlight id.');
    }
    return id;
  }

  // The rows carry no listeners: the list handles both interactions.
  listen(highlightedGroupsEl, 'change', (event) => {
    const id = rowGroupId(event.target);
    if (id === null) return;
    const names = namesOf(id);
    if (names === null) return;
    const enabled = event.target.checked;
    void act('highlight.group.toggle', { ...names, enabled }, 'Turning the highlight on or off failed')
      .then(done => {
        // Not applied: the box shows what the state holds again.
        if (done !== null || destroyed) return;
        renderedGroupsKey = null;
        renderHighlightSummary();
      });
  });
  listen(highlightedGroupsEl, 'click', (event) => {
    const target = event.target;
    const button = target !== null && typeof target === 'object' && typeof target.closest === 'function'
      ? target.closest('.list-item-remove')
      : null;
    if (button === null) return;
    const id = rowGroupId(button);
    if (id === null) return;
    event.stopPropagation();
    const names = namesOf(id);
    if (names === null) return;
    void act('highlight.group.remove', names, 'Removing the highlight failed');
  });

  let renderedGroupsKey = null;

  function renderHighlightSummary() {
    if (destroyed) return;
    const groups = state.getHighlightedGroups();
    if (!Array.isArray(groups)) {
      throw new TypeError('Highlighted groups must be an array.');
    }
    const visibleCount = state.getHighlightedCellCount();
    const totalCount = state.getTotalHighlightedCellCount();
    requireSafeInteger(
      visibleCount,
      'Visible highlighted cell count',
      0
    );
    requireSafeInteger(totalCount, 'Total highlighted cell count', 0);
    if (visibleCount > totalCount) {
      throw new RangeError(
        'Visible highlighted cell count must not exceed total count.'
      );
    }
    const seenIds = new Set();
    for (const group of groups) {
      requireGroupOnce(group);
      if (seenIds.has(group.id)) {
        throw new TypeError(
          'Highlight group ids must be unique.'
        );
      }
      seenIds.add(group.id);
    }

    let countText;
    if (totalCount === 0) {
      countText = groups.some(group => group.enabled && namedCells(group) > 0) ? 'No highlighted cell is open' : 'No cells highlighted';
    } else if (visibleCount === totalCount) {
      countText = `${formatCountOf(totalCount, 'cell')} highlighted`;
    } else {
      countText = `${formatCount(visibleCount)} of ${formatCount(totalCount)} highlighted cells visible`;
    }
    for (const countEl of highlightCountEls) {
      writeText(countEl, countText);
    }
    // Clear hides itself once nothing is highlighted: the focus it had
    // moves to the list, not to the page.
    const clearHadFocus = clearButtons.some(button => button === document.activeElement);
    for (const clearButton of clearButtons) {
      clearButton.hidden = groups.length === 0;
    }
    if (clearHadFocus && groups.length === 0) {
      restoreListItemFocus(highlightedGroupsEl, { id: null, kind: null, position: -1 }, 'highlightId');
    }

    // The rows change only when a group is added, removed, renamed or
    // switched; a visibility frame that changed none of that leaves them.
    const groupsKey = JSON.stringify(
      groups.map(group => [group.id, group.label, group.cellCount, namedCells(group), group.enabled])
    );
    if (groupsKey === renderedGroupsKey) return;
    renderedGroupsKey = groupsKey;

    // A group added, renamed or switched elsewhere (an undo, an agent) is
    // written into the rows in place (`syncListItems`).
    syncListItems(highlightedGroupsEl, groups.map(group => ({
      id: group.id,
      text: group.label,
      // A highlight whose cells are all closed says how many come back with them.
      count: group.cellCount === 0 ? `0 of ${formatCount(namedCells(group))} open` : formatCount(group.cellCount),
      enabled: group.enabled,
      noun: 'highlight'
    })), { idKey: 'highlightId', empty: null });
  }

  for (const clearButton of clearButtons) {
    listen(clearButton, 'click', () => {
      const page = state.getActivePage();
      if (page === null) return;
      void act('highlight.page.clear', { page: page.name }, 'Clearing the highlight page failed');
    });
  }

  return {
    renderHighlightSummary,
    destroy() {
      if (destroyed) return;
      destroyed = true;
      lifecycleController.abort();
    }
  };
}

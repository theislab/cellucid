/**
 * AnalysisWindowManager
 *
 * Creates floating copies of Page Analysis sub-accordion items (modes) so users can
 * run multiple analyses in parallel perspectives.
 *
 * Key properties:
 * - Copies are floating panels (details.accordion-section) rendered in #floating-panels-root,
 *   each standing in the frame the dockable owner builds for it (`panelFrame()`), with its
 *   copy and close buttons in the frame's header action bar beside the summary
 * - Copies are "floating-only" (not dockable back into the sidebar)
 * - Each window owns its own Analysis UI instance and must be cleaned up on close
 * - Settings are copied via UI exportSettings/importSettings; a copied window
 *   starts without a result, while a session window also restores its result
 *   (UI exportResult/importResult)
 * - A new window of an analysis opens at the size its last window was given
 *   (shared/analysis-view-sizes.js); on a phone every window is a bottom sheet
 */

import { getDockableAccordions } from '../../dockable-accordions-registry.js';
import { SIDEBAR_MIN_WIDTH_PX } from '../../sidebar-metrics.js';
import { isFiniteNumber } from '../shared/number-utils.js';
import { analysisViewSizes } from '../shared/analysis-view-sizes.js';
import { expandPagesWithDerived } from '../shared/page-derivation-utils.js';
import { isPlainRecord, requireExactKeys } from '../../../utils/exact-record.js';
import { isLeftOutResult } from '../shared/analysis-result-session.js';
import { promiseWithResolvers } from '../../../utils/promise-resolvers.js';
import { createShape } from '../../ui/components/shape.js';

function requireNonEmptyString(value, label) {
  if (typeof value !== 'string' || value.length === 0) {
    throw new TypeError(`${label} must be a non-empty string`);
  }
}

function requireDockableAccordions() {
  const dockable = getDockableAccordions();
  if (
    dockable === null ||
    typeof dockable !== 'object' ||
    dockable.floatingRoot === null ||
    typeof dockable.floatingRoot !== 'object' ||
    typeof dockable.floatingRoot.appendChild !== 'function' ||
    typeof dockable.register !== 'function' ||
    typeof dockable.float !== 'function' ||
    typeof dockable.place !== 'function' ||
    typeof dockable.unregister !== 'function' ||
    typeof dockable.panelFrame !== 'function'
  ) {
    throw new Error(
      'Analysis windows require an initialized dockable-accordions registry'
    );
  }
  return dockable;
}

function createWindowId(counter) {
  const rand = Math.random().toString(36).slice(2, 8);
  return `analysiswin-${counter}-${rand}`;
}

function getHeaderTitleForMode(typeInfo, modeId) {
  requireNonEmptyString(typeInfo.name, `Analysis mode "${modeId}" name`);
  return typeInfo.name;
}

function isDomRectLike(rect) {
  return (
    rect !== null &&
    typeof rect === 'object' &&
    isFiniteNumber(rect.left) &&
    isFiniteNumber(rect.top) &&
    isFiniteNumber(rect.right) &&
    isFiniteNumber(rect.width) &&
    isFiniteNumber(rect.height)
  );
}

function requireSessionRect(rect) {
  requireExactKeys(
    rect,
    ['height', 'left', 'top', 'width'],
    'Analysis window rect'
  );
  if (
    !isFiniteNumber(rect.left) ||
    !isFiniteNumber(rect.top) ||
    !isFiniteNumber(rect.width) ||
    !isFiniteNumber(rect.height) ||
    rect.width <= 0 ||
    rect.height <= 0
  ) {
    throw new TypeError(
      'Analysis window rect requires finite left/top and positive finite width/height'
    );
  }
}

/** `--pos-*` is written by `StyleManager.setPosition()` as a bare pixel length. */
const PANEL_LENGTH_PATTERN = /^(-?(?:\d+(?:\.\d+)?|\.\d+))px$/;

/**
 * A window's own box: `--pos-x/y/width/height` on its frame. A measurement
 * would report what the stylesheet drew instead — the header height of a
 * collapsed window, the full screen of a phone sheet.
 *
 * @param {HTMLElement} frame
 * @param {string} windowId
 */
function readWindowRect(frame, windowId) {
  const read = (property) => {
    const match = PANEL_LENGTH_PATTERN.exec(frame.style.getPropertyValue(property).trim());
    if (match === null) {
      throw new TypeError(`Analysis window "${windowId}" ${property} must be a pixel length`);
    }
    return Number(match[1]);
  };
  return {
    left: read('--pos-x'),
    top: read('--pos-y'),
    width: read('--pos-width'),
    height: read('--pos-height')
  };
}

/** A window's place: its box and whether it is open (`exportWindowPlaces`). */
function requireWindowPlace(place) {
  requireExactKeys(place, ['open', 'rect'], 'Analysis window place');
  requireSessionRect(place.rect);
  if (typeof place.open !== 'boolean') {
    throw new TypeError('Analysis window place open must be a boolean');
  }
}

function requireWindowEntry(entry) {
  if (
    entry === null ||
    typeof entry !== 'object' ||
    typeof entry.frame?.getBoundingClientRect !== 'function'
  ) {
    throw new TypeError('Analysis window registry contains an invalid entry');
  }
}

function requireSettings(settings) {
  if (!isPlainRecord(settings)) {
    throw new TypeError('Analysis window settings must be an object');
  }
  return structuredClone(settings);
}

function isPromiseLike(value) {
  return (
    value !== null &&
    (typeof value === 'object' || typeof value === 'function') &&
    typeof value.then === 'function'
  );
}

function createOwnedOperation(assign, operation) {
  const { promise: task, resolve: resolveOperation, reject: rejectOperation } = promiseWithResolvers();
  assign(task);
  void Promise.resolve()
    .then(operation)
    .then(resolveOperation, rejectOperation);
  return task;
}

function appendRejectedOutcomes(errors, outcomes) {
  for (const outcome of outcomes) {
    if (outcome.status === 'rejected') {
      errors.push(outcome.reason);
    }
  }
}

function throwLifecycleErrors(errors, message) {
  const exactErrors = [...new Set(errors)];
  if (exactErrors.length === 1) throw exactErrors[0];
  if (exactErrors.length > 1) {
    throw new AggregateError(exactErrors, message);
  }
}

function observeWindowAction(action, context) {
  try {
    const result = action();
    if (isPromiseLike(result)) {
      void Promise.resolve(result).catch(error => {
        console.error(`[AnalysisWindowManager] ${context} failed:`, error);
      });
    }
  } catch (error) {
    console.error(`[AnalysisWindowManager] ${context} failed:`, error);
  }
}

export class AnalysisWindowManager {
  /**
   * @param {Object} options
   * @param {import('../../analysis/comparison-module.js').ComparisonModule} options.comparisonModule
   * @param {import('./analysis-ui-manager.js').AnalysisUIManager} options.uiManager
   * @param {HTMLElement} [options.sidebar] - Sidebar element (for initial positioning)
   */
  constructor(options) {
    if (
      options === null ||
      typeof options !== 'object' ||
      options.comparisonModule === null ||
      typeof options.comparisonModule !== 'object' ||
      options.uiManager === null ||
      typeof options.uiManager !== 'object' ||
      options.sidebar === null ||
      typeof options.sidebar !== 'object'
    ) {
      throw new TypeError(
        'AnalysisWindowManager requires comparisonModule, uiManager, and sidebar'
      );
    }
    this._comparisonModule = options.comparisonModule;
    this._uiManager = options.uiManager;
    this._sidebar = options.sidebar;

    /** @type {Map<string, { id: string, modeId: string, details: HTMLDetailsElement, frame: HTMLElement, content: HTMLDivElement, ui: any, lastKnownPageIds: string[], headerTitle: string, floatConstraints: any }>} */
    this._windows = new Map();

    this._counter = 0;
    this._activeCreationTasks = new Set();
    this._closeTasks = new Map();
    this._activeCloseTasks = new Set();
    this._closeAllPromise = null;
  }

  /**
   * The open windows in the order they opened: their number (1 for the
   * first) is how an action names one.
   * @returns {Array<{id: string, number: number, modeId: string, title: string, ui: any, details: HTMLDetailsElement}>}
   */
  listWindows() {
    return [...this._windows.values()].map((entry, index) => ({
      id: entry.id,
      number: index + 1,
      modeId: entry.modeId,
      title: entry.headerTitle,
      ui: entry.ui,
      details: entry.details
    }));
  }

  /** A window's number (`listWindows`), or 0 when it is not open. */
  windowNumberOf(windowId) {
    return [...this._windows.keys()].indexOf(windowId) + 1;
  }

  /**
   * Resolves once the work a window's analysis set off has settled (a new
   * window's first update after its delay: `whenSettled`), so the step that
   * opened or copied it holds what that work changes. `signal`: what stops
   * the change that waits; when it aborts, the window's work is stopped and
   * the wait throws why once it has ended (`BaseAnalysisUI.whenSettled`).
   * @param {string} windowId
   * @param {{signal?: AbortSignal|null}} [how]
   * @returns {Promise<void>}
   */
  whenWindowSettled(windowId, { signal = null } = {}) {
    return this._windows.get(windowId)?.ui?.whenSettled?.({ signal }) ?? Promise.resolve();
  }

  getWindowCount() {
    return this._windows.size;
  }

  /**
   * Export all floating analysis windows as session restore descriptors, in
   * the order they opened (window 1 first, as actions number them).
   *
   * The `analysis` state domain holds these: each window's analysis, its
   * settings and the shown result (`ui.exportResult()`: null, or
   * `{kind, version, payload}` of JSON values and typed arrays; see
   * shared/analysis-result-session.js). Where a window stands, its size and
   * whether it is folded are its place (`exportWindowPlaces`), which the
   * `layout` domain holds with every other panel's.
   *
   * @returns {Array<{ modeId: string, settings: any, result: null|Object, headerTitle: string }>}
   */
  exportSessionWindows() {
    return [...this._windows.values()].map(entry => {
      requireWindowEntry(entry);
      if (typeof entry.ui?.exportSettings !== 'function') {
        throw new TypeError(
          `Analysis window "${entry.id}" UI must implement exportSettings()`
        );
      }
      requireNonEmptyString(entry.modeId, 'Analysis window modeId');
      requireNonEmptyString(entry.headerTitle, 'Analysis window headerTitle');
      return {
        modeId: entry.modeId,
        settings: requireSettings(entry.ui.exportSettings()),
        result: entry.ui.exportResult(),
        headerTitle: entry.headerTitle
      };
    });
  }

  /**
   * Each open window's place, in the order they opened: its own box (not
   * the collapsed or phone layout the stylesheet may be drawing) and whether
   * it is open (unfolded). Which window is in front is not part of it: a
   * press on a window raises it (`dockable-accordions.js`), and raising a
   * panel is not a step.
   *
   * @returns {Array<{ rect: { left: number, top: number, width: number, height: number }, open: boolean }>}
   */
  exportWindowPlaces() {
    return [...this._windows.values()].map(entry => {
      requireWindowEntry(entry);
      const rect = readWindowRect(entry.frame, entry.id);
      requireSessionRect(rect);
      return { rect, open: entry.details.open === true };
    });
  }

  /**
   * Put each open window at its place (`exportWindowPlaces`'s shape, one
   * per open window, in order). Every place is checked before any window
   * moves; a window already where it should be is not touched, so which one
   * is in front stays. Nothing here is a step: the folds and moves it makes
   * find nothing new to record. Places for fewer or more windows than are
   * open (the `analysis` domain left as it is, its recording switched off)
   * are applied to the windows both name, in order: the rest stay where they
   * are, and the extra places are ignored.
   *
   * @param {Array<{ rect: { left: number, top: number, width: number, height: number }, open: boolean }>} places
   */
  applyWindowPlaces(places) {
    if (!Array.isArray(places)) throw new TypeError('Analysis window places must be a list');
    const entries = [...this._windows.values()];
    places.forEach(requireWindowPlace);
    const dockable = requireDockableAccordions();
    entries.slice(0, places.length).forEach((entry, index) => {
      const { rect, open } = places[index];
      const now = readWindowRect(entry.frame, entry.id);
      if (now.left !== rect.left || now.top !== rect.top || now.width !== rect.width || now.height !== rect.height) {
        dockable.place(entry.details, { ...rect });
      }
      if (entry.details.open !== open) entry.details.open = open;
    });
  }

  /**
   * The sizes remembered per analysis (the `layout` domain holds them).
   * @returns {{window: Object, expandedView: Object}}
   */
  exportViewSizes() {
    return analysisViewSizes.exportSizes();
  }

  /**
   * Replace the sizes remembered per analysis with a session's.
   * @param {{window: Object, expandedView: Object}} sizes
   */
  importViewSizes(sizes) {
    analysisViewSizes.importSizes(sizes, modeId => this._uiManager.getTypeInfo(modeId) !== null);
  }

  /**
   * Create a floating analysis window from a session restore descriptor:
   * its analysis and settings, then its result, at `place` (its box and
   * open state, `exportWindowPlaces`'s shape), or where a new window of its
   * analysis opens when `place` is null. With a result the window ID comes
   * once the result is shown; a refused result closes the window again. A
   * result a shared session left out (`isLeftOutResult`) opens the window
   * with its settings and no result (`importLeftOutResult`).
   *
   * @param {{ modeId: string, settings: Object, result: null|Object, headerTitle: string }} descriptor
   * @param {{ rect: { left: number, top: number, width: number, height: number }, open: boolean }|null} [place]
   * @returns {string|Promise<string>} windowId, or a promise of it (or of the
   *   failure, after rollback)
   */
  createFromSessionDescriptor(descriptor, place = null) {
    this._assertWindowCreationAvailable();
    requireExactKeys(
      descriptor,
      ['headerTitle', 'modeId', 'result', 'settings'],
      'Analysis window descriptor'
    );
    requireNonEmptyString(descriptor.modeId, 'Analysis window descriptor modeId');
    if (place !== null) requireWindowPlace(place);
    const settings = requireSettings(descriptor.settings);
    requireNonEmptyString(
      descriptor.headerTitle,
      'Analysis window descriptor headerTitle'
    );

    const { result } = descriptor;
    if (result !== null && !isPlainRecord(result)) {
      throw new TypeError('Analysis window descriptor result must be null or an object');
    }

    const remembered = analysisViewSizes.windowSize(descriptor.modeId);
    const created = this._createWindow(descriptor.modeId, settings, place === null
      ? { headerTitle: descriptor.headerTitle, ...(remembered === null ? {} : { preferredSize: remembered }) }
      : {
        left: place.rect.left,
        top: place.rect.top,
        preferredSize: { width: place.rect.width, height: place.rect.height },
        headerTitle: descriptor.headerTitle,
        open: place.open
      });
    if (result === null || typeof created !== 'string') return created;
    const ui = this._windows.get(created)?.ui;
    return Promise.resolve()
      .then(() => (isLeftOutResult(result) ? ui.importLeftOutResult(result) : ui.importResult(result)))
      .then(
        () => created,
        async error => {
          try {
            await this.closeWindow(created);
          } catch (closeError) {
            throw new AggregateError(
              [error, closeError],
              `Analysis window "${created}" result restore and its close both failed`
            );
          }
          throw error;
        }
      );
  }

  /**
   * Create a floating copy from the embedded (sidebar) analysis mode instance.
   * @param {string} modeId
   * @param {{ sourceRect?: DOMRect, preferredSize?: { width?: number, height?: number }, constraints?: any, headerTitle?: string }} [options]
   * @returns {string|Promise<never>} windowId, or an awaitable failed rollback
   */
  copyFromEmbedded(modeId, options = {}) {
    this._assertWindowCreationAvailable();
    requireNonEmptyString(modeId, 'Analysis mode ID');
    if (typeof this._uiManager.getUI !== 'function') {
      throw new TypeError('Analysis UI manager must implement getUI()');
    }
    const originUi = this._uiManager.getUI(modeId);
    if (originUi === null || typeof originUi !== 'object') {
      throw new Error(`Analysis UI is not registered: ${modeId}`);
    }
    if (typeof originUi.exportSettings !== 'function') {
      throw new TypeError(
        `Analysis UI "${modeId}" must implement exportSettings()`
      );
    }
    const settings = requireSettings(originUi.exportSettings());
    // A new window opens at the size the last one of this analysis was given.
    const remembered = analysisViewSizes.windowSize(modeId);
    return this._createWindow(
      modeId,
      settings,
      remembered === null ? options : { ...options, preferredSize: remembered }
    );
  }

  /**
   * Create a floating copy from an existing floating window.
   * @param {string} windowId
   * @returns {string|Promise<never>}
   */
  copyFromWindow(windowId) {
    this._assertWindowCreationAvailable();
    requireNonEmptyString(windowId, 'Analysis window ID');
    const entry = this._windows.get(windowId);
    if (!entry) {
      throw new Error(`Analysis window not found: ${windowId}`);
    }
    if (typeof entry.ui?.exportSettings !== 'function') {
      throw new TypeError(
        `Analysis window "${windowId}" UI must implement exportSettings()`
      );
    }
    const rect = entry.frame.getBoundingClientRect();
    const settings = requireSettings(entry.ui.exportSettings());
    return this._createWindow(entry.modeId, settings, {
      sourceRect: rect,
      preferredSize: { width: rect.width, height: rect.height },
      constraints: entry.floatConstraints,
      headerTitle: entry.headerTitle
    });
  }

  /**
   * Close a floating analysis window and cleanup resources.
   * @param {string} windowId
   * @returns {Promise<void>}
   */
  closeWindow(windowId) {
    requireNonEmptyString(windowId, 'Analysis window ID');
    this._closeTasks ??= new Map();
    this._activeCloseTasks ??= new Set();
    const existingTask = this._closeTasks.get(windowId);
    if (existingTask !== undefined) return existingTask;
    const entry = this._windows.get(windowId);
    if (!entry) {
      throw new Error(`Analysis window not found: ${windowId}`);
    }
    const dockable = requireDockableAccordions();
    const task = createOwnedOperation(
      ownedTask => {
        this._closeTasks.set(windowId, ownedTask);
        this._activeCloseTasks.add(ownedTask);
        // Retire synchronously from every public registry surface. The
        // container remains connected until its UI finishes asynchronous
        // teardown, but it can no longer be copied, exported, or counted.
        this._windows.delete(windowId);
      },
      async () => {
        const errors = [];
        try {
          dockable.unregister(entry.details);
        } catch (error) {
          errors.push(error);
        }

        try {
          await entry.ui.destroy();
        } catch (error) {
          errors.push(error);
        }

        try {
          entry.frame.remove();
        } catch (error) {
          errors.push(error);
        }
        throwLifecycleErrors(
          errors,
          `Failed to close analysis window "${windowId}"`
        );
      }
    );
    const releaseActiveTask = () => {
      this._activeCloseTasks.delete(task);
    };
    void task.then(releaseActiveTask, releaseActiveTask);
    return task;
  }

  closeAll() {
    if (this._closeAllPromise !== null &&
        this._closeAllPromise !== undefined) {
      return this._closeAllPromise;
    }
    this._activeCloseTasks ??= new Set();
    this._activeCreationTasks ??= new Set();
    const task = createOwnedOperation(
      ownedTask => {
        this._closeAllPromise = ownedTask;
      },
      async () => {
        const errors = [];
        const closeTasks = new Set([
          ...this._activeCreationTasks,
          ...this._activeCloseTasks
        ]);
        for (const id of [...this._windows.keys()]) {
          try {
            closeTasks.add(this.closeWindow(id));
          } catch (error) {
            errors.push(error);
          }
        }
        if (closeTasks.size > 0) {
          const outcomes = await Promise.allSettled([...closeTasks]);
          appendRejectedOutcomes(errors, outcomes);
        }
        throwLifecycleErrors(
          errors,
          'Failed to close all analysis windows'
        );
      }
    );
    const releaseTask = () => {
      if (this._closeAllPromise === task) {
        this._closeAllPromise = null;
      }
    };
    void task.then(releaseTask, releaseTask);
    return task;
  }

  /**
   * Propagate page add/remove/rename events to all floating windows.
   * Mirrors ComparisonModule "select all" preservation semantics per window.
   */
  onPagesChanged() {
    const pages = this._comparisonModule.dataLayer.getPages();
    if (!Array.isArray(pages)) {
      throw new TypeError('Analysis data layer must return an array of pages');
    }
    const currentPageIds = pages.map(p => p.id);
    const selectablePageIds = this._getSelectablePageIds(pages);
    const selectablePageIdSet = new Set(selectablePageIds);
    const selectableBasePageIds = currentPageIds.filter(
      pageId => selectablePageIdSet.has(pageId)
    );

    for (const entry of this._windows.values()) {
      const ui = entry.ui;
      if (
        typeof ui.onPageSelectionChange !== 'function' ||
        typeof ui.getSelectedPages !== 'function'
      ) {
        throw new TypeError(
          `Analysis window "${entry.id}" UI is missing its page selection API`
        );
      }

      if (!Array.isArray(entry.lastKnownPageIds)) {
        throw new TypeError(
          `Analysis window "${entry.id}" has invalid page history`
        );
      }
      const previousPageIds = entry.lastKnownPageIds;
      const previousPageIdSet = new Set(previousPageIds);
      if (!Array.isArray(entry.lastKnownSelectableBasePageIds)) {
        throw new TypeError(
          `Analysis window "${entry.id}" has invalid selectable-page history`
        );
      }
      const previousSelectableBasePageIds =
        entry.lastKnownSelectableBasePageIds;
      const previousSelectableBasePageIdSet =
        new Set(previousSelectableBasePageIds);
      const addedSelectableBasePageIds = selectableBasePageIds.filter(
        id => !previousPageIdSet.has(id) ||
          !previousSelectableBasePageIdSet.has(id)
      );
      const previousSelection = ui.getSelectedPages();
      if (!Array.isArray(previousSelection)) {
        throw new TypeError(
          `Analysis window "${entry.id}" selected pages must be an array`
        );
      }
      const previousSelectionSet = new Set(previousSelection);

      const hadAllPreviously =
        previousSelectableBasePageIds.length > 0 &&
        previousSelectableBasePageIds.every(
          id => previousSelectionSet.has(id)
        );

      const nextSelection = previousSelection.filter(
        id => selectablePageIdSet.has(id)
      );
      const nextSelectionSet = new Set(nextSelection);

      if (hadAllPreviously) {
        for (const id of addedSelectableBasePageIds) {
          if (!nextSelectionSet.has(id)) {
            nextSelectionSet.add(id);
            nextSelection.push(id);
          }
        }
      }

      ui.onPageSelectionChange(nextSelection);

      entry.lastKnownPageIds = currentPageIds;
      entry.lastKnownSelectableBasePageIds = selectableBasePageIds;
    }
  }

  /**
   * Propagate highlight changes (cell counts) to all floating windows.
   */
  onHighlightChanged() {
    const pages = this._comparisonModule.dataLayer.getPages();
    if (!Array.isArray(pages)) {
      throw new TypeError('Analysis data layer must return an array of pages');
    }
    const selectablePageIds = this._getSelectablePageIds(pages);
    const selectablePageIdSet = new Set(selectablePageIds);
    const basePageIdSet = new Set(pages.map(page => page.id));
    const selectableBasePageIds = selectablePageIds.filter(
      pageId => basePageIdSet.has(pageId)
    );

    for (const entry of this._windows.values()) {
      if (
        typeof entry.ui?.getSelectedPages !== 'function' ||
        typeof entry.ui?.onPageSelectionChange !== 'function' ||
        typeof entry.ui?.onHighlightChanged !== 'function'
      ) {
        throw new TypeError(
          `Analysis window "${entry.id}" UI is missing its highlight page API`
        );
      }
      const previousSelection = entry.ui.getSelectedPages();
      if (!Array.isArray(previousSelection)) {
        throw new TypeError(
          `Analysis window "${entry.id}" selected pages must be an array`
        );
      }
      const nextSelection = previousSelection.filter(
        pageId => selectablePageIdSet.has(pageId)
      );
      if (
        nextSelection.length !== previousSelection.length ||
        nextSelection.some(
          (pageId, index) => pageId !== previousSelection[index]
        )
      ) {
        entry.ui.onPageSelectionChange(nextSelection);
      }
      entry.lastKnownSelectableBasePageIds = selectableBasePageIds;
      entry.ui.onHighlightChanged();
    }
  }

  /** The shown cells changed (a filter): every window's analysis hears it. */
  onCellVisibilityChanged() {
    for (const entry of this._windows.values()) {
      entry.ui.onCellVisibilityChanged?.();
    }
  }

  /** The gene list was read: each window lists it (`BaseAnalysisUI.onGenesListed`). */
  onGenesListed() {
    for (const entry of this._windows.values()) {
      entry.ui.onGenesListed();
    }
  }

  /** The fields changed: each window offers the fields there are now (`BaseAnalysisUI.onFieldsChanged`). */
  onFieldsChanged() {
    for (const entry of this._windows.values()) {
      entry.ui.onFieldsChanged();
    }
  }

  // ===========================================================================
  // Internal helpers
  // ===========================================================================

  _getSelectablePageIds(basePages) {
    const pages = expandPagesWithDerived(
      basePages,
      { includeRestOf: true }
    );
    const selectablePageIds = [];
    const seenPageIds = new Set();
    for (const page of pages) {
      if (
        page === null ||
        typeof page !== 'object' ||
        Array.isArray(page) ||
        typeof page.id !== 'string' ||
        page.id.length === 0
      ) {
        throw new TypeError(
          'Analysis window pages require a non-empty string id'
        );
      }
      if (seenPageIds.has(page.id)) {
        throw new TypeError(
          `Analysis window page ID "${page.id}" is duplicated`
        );
      }
      seenPageIds.add(page.id);
      const cellCount =
        this._comparisonModule.dataLayer.getCellCountForPageId(page.id);
      if (!Number.isSafeInteger(cellCount) || cellCount < 0) {
        throw new TypeError(
          `Analysis window page "${page.id}" cell count must be a non-negative safe integer`
        );
      }
      if (cellCount > 0) {
        selectablePageIds.push(page.id);
      }
    }
    return selectablePageIds;
  }

  _createWindow(modeId, settings, options = {}) {
    this._assertWindowCreationAvailable();
    this._activeCreationTasks ??= new Set();
    this._closeTasks ??= new Map();
    this._activeCloseTasks ??= new Set();
    for (const [closedId, closeTask] of this._closeTasks) {
      if (!this._activeCloseTasks.has(closeTask)) {
        this._closeTasks.delete(closedId);
      }
    }
    requireNonEmptyString(modeId, 'Analysis mode ID');
    const exactSettings = requireSettings(settings);
    if (typeof this._uiManager.getTypeInfo !== 'function') {
      throw new TypeError('Analysis UI manager must implement getTypeInfo()');
    }
    const typeInfo = this._uiManager.getTypeInfo(modeId);
    if (typeInfo === null || typeof typeInfo !== 'object') {
      throw new Error(`Unknown analysis mode: ${modeId}`);
    }
    if (typeof typeInfo.factory !== 'function') {
      throw new TypeError(`Analysis mode "${modeId}" must define a factory`);
    }
    if (!isPlainRecord(typeInfo.factoryOptions)) {
      throw new TypeError(
        `Analysis mode "${modeId}" factoryOptions must be an object`
      );
    }

    const dockable = requireDockableAccordions();
    const headerTitle = options.headerTitle === undefined
      ? getHeaderTitleForMode(typeInfo, modeId)
      : options.headerTitle;
    requireNonEmptyString(headerTitle, 'Analysis window headerTitle');
    const preferredSize = this._resolvePreferredSize(options);
    const floatConstraints = this._resolveFloatConstraints(options);
    const hasLeft = options.left !== undefined;
    const hasTop = options.top !== undefined;
    if (hasLeft !== hasTop) {
      throw new TypeError(
        'Analysis window position requires both left and top'
      );
    }
    if (
      hasLeft &&
      (!isFiniteNumber(options.left) || !isFiniteNumber(options.top))
    ) {
      throw new TypeError('Analysis window left and top must be finite numbers');
    }
    const computed = hasLeft
      ? { left: options.left, top: options.top }
      : this._computeInitialPosition(options.sourceRect);

    this._counter += 1;
    const windowId = createWindowId(this._counter);

    const details = document.createElement('details');
    details.className = 'accordion-section analysis-window-panel';
    details.open = true;
    details.dataset.analysisWindowId = windowId;
    details.dataset.analysisMode = modeId;
    // Floating analysis windows are reconstructed from session bundles; exclude them from
    // generic UI control capture/restore.
    details.setAttribute('data-state-serializer-skip', 'true');
    // Folded or unfolded from its title bar: a step (`analysis.window.collapse`).
    // The toggle a restore or the action itself causes finds nothing new to
    // record. The toggle its own opening queues (open as it was made, or as
    // a restored window was saved) is no fold at all: it is let pass, so a
    // step that waits for the new window's first update is not preceded by
    // a fold step.
    let madeOpen = details.open;
    details.addEventListener('toggle', () => {
      if (!this._windows.has(windowId) || details.open === madeOpen) return;
      madeOpen = null;
      this._comparisonModule.recordAnalysisChange?.(null, 'window-collapse', {
        window: this.windowNumberOf(windowId), collapsed: !details.open
      });
    });

    const summary = document.createElement('summary');

    const titleEl = document.createElement('span');
    titleEl.className = 'disclosure-title';
    titleEl.textContent = headerTitle;
    // A narrow window ends its title in an ellipsis; the tooltip has it all.
    titleEl.title = headerTitle;

    summary.appendChild(titleEl);
    details.appendChild(summary);

    // Header actions (their marks are shapes, `ui/components/shape.js`). They are handed to the
    // dockable owner, which stands them beside the summary: a summary is the
    // disclosure button itself and must not contain other controls.
    const copyLabel = `Copy ${headerTitle} analysis window`;
    const copyBtn = document.createElement('button');
    copyBtn.type = 'button';
    copyBtn.className = 'accordion-copy-btn';
    copyBtn.append(createShape('squares'));
    copyBtn.title = copyLabel;
    copyBtn.setAttribute('aria-label', copyLabel);
    copyBtn.addEventListener('click', () => {
      const from = this.windowNumberOf(windowId);
      observeWindowAction(
        () => Promise.resolve(this.copyFromWindow(windowId)).then(copyId => {
          this._comparisonModule.recordAnalysisChange?.(null, 'window-copy', { window: from }, { after: this.whenWindowSettled(copyId) });
        }),
        `copy of analysis window "${windowId}"`
      );
    });

    // Maximize fills the free area beside the sidebar; pressed again (or a
    // double-click on the header) it gives the window back its size. The
    // dockable owner keeps the button's label and pressed state.
    const maximizeBtn = document.createElement('button');
    maximizeBtn.type = 'button';
    maximizeBtn.className = 'accordion-maximize-btn';
    maximizeBtn.title = 'Maximize window';
    maximizeBtn.setAttribute('aria-label', 'Maximize window');
    maximizeBtn.setAttribute('aria-pressed', 'false');
    maximizeBtn.addEventListener('click', () => {
      observeWindowAction(
        () => dockable.toggleMaximize(details),
        `maximize of analysis window "${windowId}"`
      );
    });

    const closeLabel = `Close ${headerTitle} analysis window`;
    const closeBtn = document.createElement('button');
    closeBtn.type = 'button';
    closeBtn.className = 'accordion-close-btn';
    closeBtn.title = closeLabel;
    closeBtn.setAttribute('aria-label', closeLabel);
    closeBtn.addEventListener('click', () => {
      const number = this.windowNumberOf(windowId);
      observeWindowAction(
        () => Promise.resolve(this.closeWindow(windowId)).then(() => {
          this._comparisonModule.recordAnalysisChange?.(null, 'window-close', { window: number, title: headerTitle });
        }),
        `close of analysis window "${windowId}"`
      );
    });

    // The open/closed chevron is decoration that closes the header row, after
    // the buttons, as it always has; it ignores the pointer, so a press on it
    // reaches the summary underneath.
    const chevron = document.createElement('span');
    chevron.className = 'disclosure-chevron';
    chevron.setAttribute('aria-hidden', 'true');

    const content = document.createElement('div');
    content.className = 'accordion-content';
    details.appendChild(content);

    const currentPages = this._comparisonModule.dataLayer.getPages();
    if (!Array.isArray(currentPages)) {
      throw new TypeError('Analysis data layer must return an array of pages');
    }
    const currentPageIds = [];
    const seenPageIds = new Set();
    for (const page of currentPages) {
      if (
        page === null ||
        typeof page !== 'object' ||
        typeof page.id !== 'string' ||
        page.id.length === 0
      ) {
        throw new TypeError('Analysis pages require non-empty string IDs');
      }
      if (seenPageIds.has(page.id)) {
        throw new TypeError(`Analysis page ID "${page.id}" is duplicated`);
      }
      seenPageIds.add(page.id);
      currentPageIds.push(page.id);
    }
    const currentPageIdSet = new Set(currentPageIds);
    const currentSelectableBasePageIds = this._getSelectablePageIds(
      currentPages
    ).filter(pageId => currentPageIdSet.has(pageId));

    const windowEntry = {
      id: windowId,
      modeId,
      details,
      frame: null,
      content,
      ui: null,
      lastKnownPageIds: currentPageIds,
      lastKnownSelectableBasePageIds: currentSelectableBasePageIds,
      headerTitle,
      floatConstraints
    };

    dockable.floatingRoot.appendChild(details);
    let ui = null;
    let registrationAttempted = false;
    try {
      const {
        onConfigChange: _embeddedConfigCallback,
        ...factoryOptions
      } = typeInfo.factoryOptions;

      ui = typeInfo.factory({
        ...factoryOptions,
        comparisonModule: this._comparisonModule,
        dataLayer: this._comparisonModule.dataLayer,
        multiVariableAnalysis: this._comparisonModule.multiVariableAnalysis,
        container: content,
        instanceId: windowId
      });

      if (
        ui === null ||
        typeof ui !== 'object' ||
        ui._container !== content
      ) {
        throw new TypeError(
          `Analysis factory "${modeId}" must return a fully initialized UI in the supplied container`
        );
      }
      for (const method of [
        'destroy',
        'exportResult',
        'exportSettings',
        'getSelectedPages',
        'importResult',
        'importSettings',
        'onHighlightChanged',
        'onPageSelectionChange'
      ]) {
        if (typeof ui[method] !== 'function') {
          throw new TypeError(
            `Analysis factory "${modeId}" UI must implement ${method}()`
          );
        }
      }
      ui.importSettings(exactSettings);
      windowEntry.ui = ui;
      registrationAttempted = true;
      dockable.register(details, {
        dockable: false,
        actions: [copyBtn, maximizeBtn, closeBtn, chevron],
        // The size the user gives a window is the size the next window of
        // this analysis opens at.
        onGeometryChange: size => analysisViewSizes.rememberWindowSize(modeId, size),
        // A move or resize the person made: a step (`analysis.window.place`).
        onPlaced: rect => this._comparisonModule.recordAnalysisChange?.(null, 'window-place', {
          window: this.windowNumberOf(windowId), ...rect
        }),
        sheet: true
      });
      windowEntry.frame = dockable.panelFrame(details);
      windowEntry.frame.classList.add('analysis-window-frame');
      dockable.float(details, {
        left: computed.left,
        top: computed.top,
        preferredSize,
        constraints: floatConstraints,
        // A window opened now finds a free spot; one restored to a saved
        // position keeps it.
        besideOpenWindows: !hasLeft
      });
      // A restored window takes back its saved open state; it opens in front, as any window does.
      if (options.open !== undefined) details.open = options.open;
      madeOpen = details.open;
      this._windows.set(windowId, windowEntry);
      return windowId;
    } catch (error) {
      const cleanupErrors = [];
      if (registrationAttempted) {
        try {
          dockable.unregister(details);
        } catch (cleanupError) {
          cleanupErrors.push(cleanupError);
        }
      }
      let destroyResult;
      if (ui && typeof ui.destroy === 'function') {
        try {
          destroyResult = ui.destroy();
        } catch (cleanupError) {
          cleanupErrors.push(cleanupError);
        }
      }

      const finishRollback = () => {
        try {
          // Registration stands the window in a frame; take out whichever
          // element holds it now.
          (dockable.panelFrame(details) ?? details).remove();
        } catch (cleanupError) {
          cleanupErrors.push(cleanupError);
        }
        this._windows.delete(windowId);
        if (cleanupErrors.length > 0) {
          throw new AggregateError(
            [error, ...cleanupErrors],
            `Analysis window "${windowId}" creation and rollback failed`
          );
        }
        throw error;
      };

      let destroyIsAsync = false;
      try {
        destroyIsAsync = isPromiseLike(destroyResult);
      } catch (cleanupError) {
        cleanupErrors.push(cleanupError);
      }
      if (!destroyIsAsync) {
        return finishRollback();
      }
      const rollbackTask = Promise.resolve(destroyResult)
        .catch(cleanupError => {
          cleanupErrors.push(cleanupError);
        })
        .then(finishRollback);
      this._activeCreationTasks.add(rollbackTask);
      const releaseRollback = () => {
        this._activeCreationTasks.delete(rollbackTask);
      };
      void rollbackTask.then(releaseRollback, releaseRollback);
      return rollbackTask;
    }
  }

  _assertWindowCreationAvailable() {
    if (
      this._closeAllPromise !== null &&
      this._closeAllPromise !== undefined
    ) {
      throw new Error(
        'Cannot create an analysis window while closeAll() is in progress'
      );
    }
    if (this._comparisonModule?._destroyPromise != null) {
      throw new Error(
        'Cannot create an analysis window while Comparison destruction is in progress'
      );
    }
    if (this._comparisonModule?._datasetResetPromise != null) {
      throw new Error(
        'Cannot create an analysis window while a dataset reset is in progress'
      );
    }
  }

  _resolvePreferredSize(options = {}) {
    if (options.preferredSize !== undefined) {
      if (!isPlainRecord(options.preferredSize)) {
        throw new TypeError('Analysis window preferredSize must be an object');
      }
      const keys = Object.keys(options.preferredSize);
      if (
        keys.some(key => key !== 'width' && key !== 'height') ||
        (!keys.includes('width') && !keys.includes('height'))
      ) {
        throw new TypeError(
          'Analysis window preferredSize supports only width and height'
        );
      }
      const { width, height } = options.preferredSize;
      if (
        width !== undefined &&
        (!isFiniteNumber(width) || width <= 0)
      ) {
        throw new TypeError(
          'Analysis window preferred width must be a positive finite number'
        );
      }
      if (
        height !== undefined &&
        (!isFiniteNumber(height) || height <= 0)
      ) {
        throw new TypeError(
          'Analysis window preferred height must be a positive finite number'
        );
      }
      if (width === undefined && height === undefined) {
        throw new TypeError(
          'Analysis window preferredSize requires width or height'
        );
      }
      return {
        width,
        height
      };
    }

    if (options.sourceRect !== undefined) {
      if (
        !isDomRectLike(options.sourceRect) ||
        options.sourceRect.width <= 0 ||
        options.sourceRect.height <= 0
      ) {
        throw new TypeError(
          'Analysis window sourceRect requires a positive finite DOM rectangle'
        );
      }
      return {
        width: options.sourceRect.width,
        height: options.sourceRect.height
      };
    }

    return null;
  }

  /**
   * A window's least size. Its width is the sidebar's least width less the
   * sidebar's gutter, so the form inside lays out as it does docked; its
   * height is the content's (the dockable owner adds the header and the
   * first row). There is no greatest size but the viewport.
   *
   * @returns {{minWidth: number, minHeight: number}}
   */
  _resolveFloatConstraints(options = {}) {
    if (options.constraints !== undefined) {
      requireExactKeys(
        options.constraints,
        ['minHeight', 'minWidth'],
        'Analysis window constraints'
      );
      const { minWidth, minHeight } = options.constraints;
      if (
        !isFiniteNumber(minWidth) ||
        !isFiniteNumber(minHeight) ||
        minWidth <= 0 ||
        minHeight < 0
      ) {
        throw new TypeError('Analysis window constraints are invalid');
      }
      return structuredClone(options.constraints);
    }

    if (typeof this._sidebar.getBoundingClientRect !== 'function') {
      throw new TypeError('Analysis window sidebar must expose its geometry');
    }
    const sidebarWidth = this._sidebar.getBoundingClientRect().width;
    if (!isFiniteNumber(sidebarWidth) || sidebarWidth <= 0) {
      throw new TypeError('Analysis window sidebar width must be positive and finite');
    }
    const referenceDetails = typeof this._sidebar.querySelector === 'function'
      ? this._sidebar.querySelector('details.accordion-section')
      : null;
    const referenceWidth = referenceDetails?.getBoundingClientRect().width;
    const gutter = isFiniteNumber(referenceWidth)
      ? Math.max(0, sidebarWidth - referenceWidth)
      : 0;

    return {
      minWidth: Math.max(180, SIDEBAR_MIN_WIDTH_PX - gutter),
      minHeight: 0
    };
  }

  _computeInitialPosition(sourceRect) {
    const viewportWidth = window.innerWidth;
    const viewportHeight = window.innerHeight;
    if (
      !isFiniteNumber(viewportWidth) ||
      !isFiniteNumber(viewportHeight) ||
      viewportWidth <= 0 ||
      viewportHeight <= 0
    ) {
      throw new TypeError('Analysis window requires a positive finite viewport');
    }

    if (typeof this._sidebar.getBoundingClientRect !== 'function') {
      throw new TypeError('Analysis window sidebar must expose its geometry');
    }
    const sidebarRect = this._sidebar.getBoundingClientRect();
    if (!isDomRectLike(sidebarRect)) {
      throw new TypeError('Analysis window sidebar geometry is invalid');
    }
    if (sourceRect !== undefined && !isDomRectLike(sourceRect)) {
      throw new TypeError('Analysis window source geometry is invalid');
    }
    const baseLeft = sidebarRect.right + 24;
    const baseTop = 80;

    const anchorLeft = sourceRect === undefined ? baseLeft : sourceRect.right + 24;
    const anchorTop = sourceRect === undefined ? baseTop : sourceRect.top;

    // Light cascade so repeated copies don't fully overlap.
    const cascade = (this._windows.size % 8) * 18;

    const left = Math.min(Math.max(8, anchorLeft + cascade), Math.max(8, viewportWidth - 260));
    const top = Math.min(Math.max(8, anchorTop + cascade), Math.max(8, viewportHeight - 140));

    return { left, top };
  }
}

export function createAnalysisWindowManager(options) {
  return new AnalysisWindowManager(options);
}

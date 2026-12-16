/**
 * Quick Insights Module
 *
 * Provides immediate, automatic analysis for the active highlight page.
 * - Auto-generates insights without requiring configuration
 * - Shows key statistics and distributions for the active page
 * - Supports "Dynamic" mode (follows active page) or manual page selection
 * - Page selector in collapsible section at bottom (closed by default)
 *
 * Performance Optimizations:
 * - Uses exact typed-array statistics without JavaScript object expansion
 * - Caches computed metrics for recently accessed fields
 *
 * Extends BaseAnalysisUI for consistent lifecycle and shared utilities.
 */

import { BaseAnalysisUI } from '../base-analysis-ui.js';

// Import statistical functions from centralized module
// Import debug utilities for production-safe logging
import { debug, debugWarn } from '../../shared/debug-utils.js';

import { createMultiSelectDropdown } from '../components/multi-select-dropdown.js';
import {
  MAX_CATEGORICAL_CATEGORIES,
  isCategoricalCodes,
  missingCategoryCode
} from '../../../../data/categorical-storage-contract.js';
import { selectSorted } from '../../operations/math-utils.js';
import { getComputeManager } from '../../operations/compute-manager.js';
import { OperationType } from '../../operations/operations.js';
import { createSlicedYield } from '../../shared/concurrency-utils.js';
import { CancellableJob } from '../../../jobs/cancellable-job.js';
import { isCancellation, throwIfAborted } from '../../../../utils/abort.js';
import { analysisCostKind, runProgressively } from '../../shared/progressive-cells.js';

/**
 * Finite values from which Quick's quartiles and median are selected by an
 * analysis worker instead of on this thread.
 */
const ORDER_STATISTICS_WORKER_MIN = 500_000;
import {
  createVisibilityGatedRender,
  isPanelShown
} from '../../../ui/core/visibility-gate.js';
import {
  createEmptyState,
  createDisclosure,
  createStatusLine
} from '../../../ui/components/controls.js';
import { formatCells, formatCountOf, formatPercent, formatSignificant, countNoun } from '../../../../utils/format-units.js';
import { PageSelectorComponent, PAGE_MODE } from '../shared/page-selector.js';
import { createDomId } from '../../../utils/dom-id.js';
import { isHexColor } from '../../../../utils/hex-color.js';
import { debounce } from '../../../../utils/debounce.js';

/**
 * Quick Insights Panel
 * Automatically shows useful insights for the active highlight page
 */
export class QuickInsights extends BaseAnalysisUI {
  /**
   * Get page requirements for quick insights
   * @static
   * @returns {{ minPages: number, maxPages: number|null, description: string }}
   */
  static getRequirements() {
    return {
      minPages: 1,
      maxPages: null,
      description: 'Select at least 1 page'
    };
  }

  /**
   * @param {Object} options
   * @param {Object} options.dataLayer - Enhanced data layer instance
   * @param {HTMLElement} options.container - Container element
   */
  constructor(options) {
    super(options);

    // Container from options (can be overridden in init())
    this._container = options.container;

    // QuickInsights-specific state
    this._cache = new Map();
    /** @type {CancellableJob|null} The insights being computed */
    this._job = null;

    // Request ID to track current computation (prevents stale renders)
    this._currentRequestId = 0;

    // UI instance ID (used to avoid DOM id collisions), minted by the page's one id generator.
    this._uiId = createDomId('quick-insights');

    // User-selected obs fields to show (persist across active page switches)
    /** @type {string[]} */
    this._selectedCategoricalObsKeys = [];
    /** @type {string[]} */
    this._selectedContinuousObsKeys = [];

    /** @type {boolean} */
    this._hasUserSelectedCategoricalObsFields = false;
    /** @type {boolean} */
    this._hasUserSelectedContinuousObsFields = false;

    /** @type {{ categorical: { destroy: Function } | null, continuous: { destroy: Function } | null }} */
    this._fieldPickers = { categorical: null, continuous: null };

    // Page selection mode: 'dynamic' (follow active) or 'manual' (user-selected)
    this._pageMode = PAGE_MODE.DYNAMIC;

    // Manually selected pages (used when _pageMode === 'manual')
    /** @type {string[]} */
    this._manuallySelectedPages = [];

    // Page selector component
    /** @type {PageSelectorComponent|null} */
    this._pageSelector = null;

    /** @type {HTMLElement|null} */
    this._pageSelectorContainer = null;

    // Collapsible state (closed by default)
    this._pageSelectorExpanded = false;

    // Pending update flag (for when accordion is closed during highlight changes)
    this._pendingUpdateWhenVisible = false;
    this._visibilityGate = null;
    this._destroyPromise = null;

    // Content container (for insights, separate from page selector)
    this._contentContainer = null;

    // Bind page change handlers
    this._handlePageChange = this._handlePageChange.bind(this);
    this._handlePageColorChange = this._handlePageColorChange.bind(this);
  }

  /**
   * Cleanup any mounted field picker UI components (prevents leaked document listeners).
   * @private
   */
  _destroyFieldPickers() {
    if (this._fieldPickers.categorical) {
      this._fieldPickers.categorical.destroy();
      this._fieldPickers.categorical = null;
    }
    if (this._fieldPickers.continuous) {
      this._fieldPickers.continuous.destroy();
      this._fieldPickers.continuous = null;
    }
  }

  /**
   * Cleanup the page selector component
   * @private
   */
  _destroyPageSelector() {
    if (this._pageSelector) {
      this._pageSelector.destroy();
      this._pageSelector = null;
    }
    this._pageSelectorContainer = null;
  }

  // ===========================================================================
  // Page Selection Handlers
  // ===========================================================================

  /**
   * Handle page selection change from PageSelectorComponent
   * @param {string[]} pageIds - Selected page IDs (effective pages based on mode)
   */
  _handlePageChange(pageIds) {
    if (!this._pageSelector) {
      throw new Error(
        'Quick Insights page changes require the current page selector'
      );
    }
    this._pageMode = this._pageSelector.isDynamicMode()
      ? PAGE_MODE.DYNAMIC
      : PAGE_MODE.MANUAL;
    this._manuallySelectedPages = this._pageSelector.getSelectedPages();

    // Update collapsible header mode indicator
    this._updateModeIndicator();

    this._cache.clear();
    this._triggerUpdate();
  }

  /**
   * Handle page mode change from PageSelectorComponent
   * @param {'dynamic'|'manual'} mode - New mode
   * @param {string[]} pageIds - Effective page IDs
   */
  _handleModeChange(mode, pageIds) {
    this._pageMode = mode;
    if (mode === PAGE_MODE.MANUAL && this._pageSelector) {
      this._manuallySelectedPages = this._pageSelector.getSelectedPages();
    } else {
      this._manuallySelectedPages = [];
    }

    // Update collapsible header mode indicator
    this._updateModeIndicator();

    this._cache.clear();
    this._triggerUpdate();
  }

  /**
   * Update the mode indicator in the collapsible header
   * @private
   */
  _updateModeIndicator() {
    const modeIndicator = this._container?.querySelector(
      '.insights-page-selector-section > .disclosure-header > .disclosure-desc'
    );
    if (!modeIndicator) return;
    modeIndicator.textContent = this._describePageMode();
  }

  /**
   * The page-selection summary shown beside the "Page selection" title.
   * @private
   * @returns {string}
   */
  _describePageMode() {
    if (this._pageMode === PAGE_MODE.DYNAMIC) {
      const activePageId = this.dataLayer?.getActiveHighlightPageId?.();
      return activePageId ? this._getPageName(activePageId) : 'Dynamic';
    }
    const selectedCount = this._manuallySelectedPages.length;
    if (selectedCount === 0) return 'None';
    if (selectedCount === 1) return this._getPageName(this._manuallySelectedPages[0]);
    return `${formatCountOf(selectedCount, 'page')}`;
  }

  /**
   * Handle page color change from PageSelectorComponent
   * @param {string} pageId - Page ID
   * @param {string} color - New color
   */
  _handlePageColorChange(pageId, color) {
    this.dataLayer?.setPageColor?.(pageId, color);
    this._triggerUpdate();
  }

  /**
   * Get the effective page IDs to analyze based on current mode
   * @returns {string[]}
   * @private
   */
  _getEffectivePageIds() {
    if (this._pageMode === PAGE_MODE.DYNAMIC) {
      // Get the active highlight page
      const activePageId = this.dataLayer?.getActiveHighlightPageId?.();
      return activePageId ? [activePageId] : [];
    } else {
      return this._manuallySelectedPages;
    }
  }

  /**
   * Whether this panel can be seen: its mode region is expanded and every
   * enclosing `<details>` (the Analysis section, a floating window) is open.
   * @private
   */
  _isVisible() {
    if (this._container === null) return true;
    const region = this._container.closest('.analysis-mode-content');
    return (region === null || !region.hidden) && isPanelShown(this._container);
  }

  /**
   * Invalidate every pending/deferred computation synchronously.
   *
   * Ownership must advance when user intent changes, not when a later debounce
   * callback happens to start. Otherwise an older non-abort failure can still
   * publish during the debounce window (or while the panel is hidden).
   *
   * @returns {number} The newly owned request generation
   * @private
   */
  _beginUpdateIntent() {
    this._currentRequestId++;

    // A newer request supersedes the job under way: its reads stop.
    this._job?.cancel();
    this._job = null;

    this._updateSoon.cancel();

    return this._currentRequestId;
  }

  /**
   * Stopped while a change waits for it (`whenSettled`): Quick insights' own
   * request goes too (its job canceled, its debounced update dropped).
   * @override
   * @protected
   */
  _stopInteractiveWork() {
    super._stopInteractiveWork();
    this._beginUpdateIntent();
  }

  /**
   * The insights update once page changes settle: the one debounce, made
   * when first asked for (an analysis is also made from its prototype).
   * @private
   */
  get _updateSoon() {
    this._updateSoonDebounce ??= debounce(() => {
      this._trackInteractiveTask(
        this.updateForSelectedPages(),
        'Quick Insights update'
      );
    }, 150);
    return this._updateSoonDebounce;
  }

  /**
   * Trigger debounced update
   * @private
   */
  _triggerUpdate() {
    this._beginUpdateIntent();

    // Skip fetch if not visible - will refresh when accordion opens
    if (!this._isVisible()) {
      this._pendingUpdateWhenVisible = true;
      this._setBusy(false);
      // A collapsed section or window reopens through the gate; a closed mode
      // row reopens through the comparison module, which calls
      // onVisibilityChanged(true) itself.
      if (this._container !== null && !isPanelShown(this._container)) {
        this._visibilityGate?.request();
      }
      return;
    }
    this._pendingUpdateWhenVisible = false;

    const pageIds = this._getEffectivePageIds();
    if (pageIds.length === 0) {
      this._renderEmpty();
      return;
    }

    // The region is about to be replaced; say so from the moment the update
    // is owed, not only once the debounced computation starts.
    this._setBusy(true);

    this._updateSoon();
  }

  /**
   * @param {string[]} selectedKeys
   * @param {string[]|null} availableKeys - The fields a person's or an
   *   action's choice is made from; null for a selection a state holds
   *   (a history step, a session), which is taken as it is: it may name a
   *   field the dataset no longer holds, said where the insights are shown
   * @param {string} label
   * @returns {string[]} Validated selection
   * @private
   */
  _requireSelectedKeys(selectedKeys, availableKeys, label) {
    if (!Array.isArray(selectedKeys)) {
      throw new TypeError(`${label} selection must be an array`);
    }
    if (availableKeys !== null && !Array.isArray(availableKeys)) {
      throw new TypeError(`${label} variable inventory must be an array`);
    }

    const available = availableKeys === null ? null : new Set(availableKeys);
    const out = [];
    const seen = new Set();

    for (const key of selectedKeys) {
      if (typeof key !== 'string' || key.length === 0) {
        throw new TypeError(`${label} field keys must be non-empty strings`);
      }
      if (available !== null && !available.has(key)) {
        throw new Error(`${label} field "${key}" is not available`);
      }
      if (seen.has(key)) {
        throw new Error(`${label} field "${key}" is selected more than once`);
      }
      seen.add(key);
      out.push(key);
    }

    return out;
  }

  /**
   * Build picker items from available variables.
   * @param {'categorical_obs'|'continuous_obs'} type
   * @returns {{ key: string, label: string }[]}
   * @private
   */
  _getObsVariableItems(type) {
    const vars = this.dataLayer.getAvailableVariables(type) || [];
    return vars.map(v => ({ key: v.key, label: v.name || v.key }));
  }

  /**
   * The fields a section shows: the person's choice, or, before one, the
   * first two columns of `obs` the dataset offers of that kind. An obsm
   * column (`X_pca[0]`) is a reading of an element and never a default, as
   * a dataset's launch defaults name obs columns: it is shown when chosen
   * by hand. The default is shown, never kept as a choice: opening the
   * analysis changes nothing.
   * @param {'categorical'|'continuous'} kind
   * @returns {string[]}
   * @private
   */
  _shownObsKeys(kind) {
    const categorical = kind === 'categorical';
    const chosen = categorical ? this._selectedCategoricalObsKeys : this._selectedContinuousObsKeys;
    const choseAny = categorical ? this._hasUserSelectedCategoricalObsFields : this._hasUserSelectedContinuousObsFields;
    if (choseAny || chosen.length > 0) return [...chosen];
    const variables = this.dataLayer.getAvailableVariables(categorical ? 'categorical_obs' : 'continuous_obs');
    if (!Array.isArray(variables)) {
      throw new TypeError(`${categorical ? 'Categorical' : 'Continuous'} observation variable inventory must be an array`);
    }
    return variables.filter(variable => variable.obsm === null).slice(0, 2).map(variable => variable.key);
  }

  /**
   * The chosen fields the dataset no longer holds as that kind (a computed
   * column removed since, a state put back onto a dataset without it). They
   * stay chosen and are said as such; the insights show the others.
   * @returns {string[]}
   * @private
   */
  _goneObsKeys() {
    return [
      ...this._selectedCategoricalObsKeys.filter(key => !this._hasField('categorical_obs', key)),
      ...this._selectedContinuousObsKeys.filter(key => !this._hasField('continuous_obs', key)),
    ];
  }

  /** Its page selector keeps the pages chosen by hand: it lets go of them too. @override */
  dropPages(kept) {
    super.dropPages(kept);
    this._pageSelector?.refresh();
  }

  /** Say which chosen fields the dataset no longer holds, or nothing; the line is there once the panel is drawn. @private */
  _syncGoneLine() {
    if (this._goneLine == null) return;
    const gone = this._goneObsKeys();
    if (gone.length === 0) this._getGoneLine().set();
    else this._getGoneLine().set(this._goneWords({ count: gone.length }), `${this._goneText(gone)} Choose other fields.`);
  }

  /**
   * The fields changed: the insights are computed again on the fields there
   * are now (another column under a chosen key, one that left or came back).
   * @override
   */
  onFieldsChanged() {
    if (this._isDestroyed) return;
    this._syncGoneLine();
    this._cache.clear();
    this._triggerUpdate();
  }

  /**
   * Choose the fields shown (`analysis.quick.set`): the composition
   * (`categorical`) and statistics (`continuous`) fields, by name, only the
   * kinds given. The whole choice is checked before anything changes.
   * @param {{categorical?: string[], continuous?: string[]}} fields
   * @returns {boolean} whether anything changed
   */
  setFields({ categorical, continuous }) {
    const keysOf = kind => {
      const variables = this.dataLayer.getAvailableVariables(kind);
      return Array.isArray(variables) ? variables.map(variable => variable.key) : [];
    };
    const nextCategorical = categorical === undefined ? null : this._requireSelectedKeys(categorical, keysOf('categorical_obs'), 'Categorical observation');
    const nextContinuous = continuous === undefined ? null : this._requireSelectedKeys(continuous, keysOf('continuous_obs'), 'Continuous observation');
    const before = JSON.stringify([this._selectedCategoricalObsKeys, this._selectedContinuousObsKeys,
      this._hasUserSelectedCategoricalObsFields, this._hasUserSelectedContinuousObsFields]);
    if (nextCategorical !== null) this._applyCategoricalSelection(nextCategorical);
    if (nextContinuous !== null) this._applyContinuousSelection(nextContinuous);
    const changed = JSON.stringify([this._selectedCategoricalObsKeys, this._selectedContinuousObsKeys,
      this._hasUserSelectedCategoricalObsFields, this._hasUserSelectedContinuousObsFields]) !== before;
    if (changed) {
      this._cache.clear();
      void this._trackInteractiveTask(Promise.resolve(this.updateForSelectedPages()), 'Quick fields');
    }
    return changed;
  }

  /**
   * Apply and persist the selected categorical obs fields.
   * @param {string[]} nextKeys
   * @private
   */
  _applyCategoricalSelection(nextKeys) {
    const variables = this.dataLayer.getAvailableVariables('categorical_obs');
    if (!Array.isArray(variables)) {
      throw new TypeError('Categorical observation variable inventory must be an array');
    }
    const availableKeys = variables.map(v => v.key);
    this._selectedCategoricalObsKeys = this._requireSelectedKeys(
      nextKeys,
      availableKeys,
      'Categorical observation'
    );
    this._hasUserSelectedCategoricalObsFields = true;
    this._syncGoneLine();
  }

  /**
   * Apply and persist the selected continuous obs fields.
   * @param {string[]} nextKeys
   * @private
   */
  _applyContinuousSelection(nextKeys) {
    const variables = this.dataLayer.getAvailableVariables('continuous_obs');
    if (!Array.isArray(variables)) {
      throw new TypeError('Continuous observation variable inventory must be an array');
    }
    const availableKeys = variables.map(v => v.key);
    this._selectedContinuousObsKeys = this._requireSelectedKeys(
      nextKeys,
      availableKeys,
      'Continuous observation'
    );
    this._hasUserSelectedContinuousObsFields = true;
    this._syncGoneLine();
  }

  /**
   * Initialize the Quick Insights panel
   * @param {HTMLElement} [container] - Optional container override
   */
  init(container) {
    if (container) {
      this._container = container;
    }
    this._render();
    // An update deferred while the panel was collapsed runs when it is shown.
    this._visibilityGate?.destroy();
    this._visibilityGate = createVisibilityGatedRender(
      this._container,
      () => this.onVisibilityChanged(true)
    );
  }

  /**
   * Render controls - QuickInsights auto-renders, so this is a no-op
   * @override
   */
  _renderControls() {
    // QuickInsights doesn't have traditional controls - it auto-generates insights
  }

  /**
   * Run analysis for the current selected pages
   * @override
   */
  async _runAnalysis() {
    await this.updateForSelectedPages();
  }

  /**
   * Handle page selection change - update when active page changes
   * @override
   */
  onPageSelectionChange() {
    // If in dynamic mode, update when active page changes
    if (this._pageMode === PAGE_MODE.DYNAMIC) {
      this._cache.clear();
      this._triggerUpdate();
    }
    // Refresh page selector to update available pages
    this._pageSelector?.refresh?.();
  }

  /**
   * Handle highlight changes (cells added/removed from pages)
   * Override base class to trigger update for QuickInsights
   * @override
   */
  onHighlightChanged() {
    // Update page selector cell counts
    this._pageSelector?.updateCounts();

    // Clear cache when cell counts change
    this._cache.clear();

    // Trigger update
    this._triggerUpdate();
  }

  /**
   * Handle visibility change (accordion opened/closed)
   * Triggers pending updates when becoming visible
   * @param {boolean} isVisible
   */
  onVisibilityChanged(isVisible) {
    if (isVisible && this._pendingUpdateWhenVisible) {
      this._pendingUpdateWhenVisible = false;
      this._triggerUpdate();
    }
  }

  /**
   * Update insights for selected pages (supports multiple pages)
   */
  async updateForSelectedPages() {
    const requestId = this._beginUpdateIntent();
    // What it draws next replaces the panel's insights and their buttons.
    const press = this._afterPress();
    if (press !== null) {
      await press;
      if (requestId !== this._currentRequestId) return;
    }

    // No dataset open: said as every analysis says it
    // (`validateDataRequirements`), with no page choice to make.
    const data = this.validateDataRequirements();
    this._container?.querySelector('.insights-page-selector-section')?.toggleAttribute('hidden', !data.valid);
    if (!data.valid) {
      this._setBusy(false);
      this._destroyFieldPickers();
      this._contentContainer?.replaceChildren(createStatusLine({ tone: 'muted', text: data.error }).root);
      return;
    }

    // Get effective page IDs based on mode
    const pageIds = this._getEffectivePageIds();

    // Validate selected pages against current pages
    let allPages;
    try {
      allPages = this.dataLayer.getPages();
    } catch {
      this._renderEmpty();
      return;
    }

    const validPageIds = new Set(allPages.map(p => p.id));
    const filteredPageIds = pageIds.filter(id => validPageIds.has(id));

    if (filteredPageIds.length === 0) {
      this._renderEmpty();
      return;
    }

    // The request runs as a cancellable job: Cancel (in the panel or its
    // notification) stops its reads and leaves a calm Canceled with Run
    // again; a newer request supersedes it.
    const job = new CancellableJob({
      title: 'Quick insights',
      notifications: this._notifications,
      onCancel: () => {
        if (requestId !== this._currentRequestId) return;
        this._currentRequestId++;
        this._job = null;
        this._renderJobOutcome(job);
      }
    });
    this._job = job;
    const signal = job.signal;

    this._renderLoading(job);
    const openCells = this.dataLayer.state?.pointCount ?? 0;
    // The first pass on screen, if any (`runProgressively`).
    const progress = { shown: null };
    const isCurrent = () => requestId === this._currentRequestId && job.running;

    try {
      // A first pass on a uniform sample of the open cells, when it answers
      // sooner by enough to be worth its cost (measured on this device), as
      // every analysis takes one (`shared/progressive-cells.js`).
      const insights = await runProgressively({
        kind: analysisCostKind('Quick insights'),
        dataLayer: this.dataLayer,
        job,
        isCurrent,
        progress,
        pass: sample => this._computeInsights(filteredPageIds, signal, sample),
        onFirstPass: async (first, sample) => {
          await this._afterPress();
          if (!isCurrent()) return false;
          if (!this._showInsights(first, filteredPageIds)) return false;
          this._showCellsUsed(sample, openCells, 'refining');
          return true;
        },
      });

      // Check if this request is still current (prevents stale renders)
      if (insights === null || !isCurrent()) {
        debug('QuickInsights', 'Discarding stale result for request', requestId);
        if (progress.shown !== null && requestId === this._currentRequestId) this._showCellsUsed(progress.shown, openCells, 'stopped');
        return;
      }
      await this._afterPress();
      if (!isCurrent()) return;
      job.succeed();
      if (this._job === job) this._job = null;
      if (this._showInsights(insights, filteredPageIds) && progress.shown !== null) {
        this._showCellsUsed(null, openCells, null, true);
      }
    } catch (err) {
      // Only show error if this is still the current request
      if (requestId !== this._currentRequestId) return;
      if (this._job === job) this._job = null;
      if (isCancellation(err)) {
        // Canceled, never a failure; a first pass shown stays, said to be one.
        job.cancel();
        if (progress.shown !== null) this._showCellsUsed(progress.shown, openCells, 'stopped');
        return;
      }
      console.error('[QuickInsights] Failed to compute insights:', err);
      job.fail(err);
      this._renderJobOutcome(job);
    }
  }

  /**
   * Draw `insights` for the pages still there (a page removed while they
   * were computed leaves them), with the line saying which cells they used.
   * @returns {boolean} Whether insights were drawn
   * @private
   */
  _showInsights(insights, requestedPageIds) {
    const currentPageIds = new Set(this.dataLayer.getPages().map(p => p.id));
    const stillValidPages = insights.pages?.filter(p => currentPageIds.has(p.id)) || [];
    if (stillValidPages.length === 0 && requestedPageIds.length > 0) {
      // Pages were removed during computation
      debug('QuickInsights', 'Pages removed during computation, re-rendering empty');
      this._renderEmpty();
      return false;
    }
    insights.pages = stillValidPages;
    insights.totalCells = stillValidPages.reduce((sum, p) => sum + (p.cellCount || 0), 0);
    this._renderInsights(insights);
    this._showCellsUsed(null);
    this._contentContainer?.append(this._getResultLine().root);
    this._showCellChoice(this.dataLayer.state?.cellIdentity ?? null);
    return true;
  }

  /**
   * Show how a job ended without insights: canceled or failed, with Run
   * again.
   * @param {CancellableJob} job
   * @private
   */
  _renderJobOutcome(job) {
    this._setBusy(false);
    if (!this._contentContainer) return;
    this._destroyFieldPickers();
    const view = this._getJobStatusView();
    view.show(job);
    this._contentContainer.replaceChildren(view.root);
  }

  /**
   * Run again after a cancel or a failure.
   * @override
   */
  _runAgain() {
    if (this._isDestroyed) return;
    this._trackInteractiveTask(this.updateForSelectedPages(), 'Quick insights');
  }

  /**
   * Render empty state
   */
  _renderEmpty() {
    this._setBusy(false);
    if (!this._contentContainer) return;
    this._destroyFieldPickers();
    this._contentContainer.replaceChildren(
      createEmptyState(
        'Quick Insights shows statistics for the active highlight page. '
        + 'Switch highlight pages or highlight cells to see insights.'
      )
    );
  }

  /**
   * Render loading state: the job's running state, with Cancel.
   * @param {CancellableJob} job
   */
  _renderLoading(job) {
    this._setBusy(true);
    if (!this._contentContainer) return;
    this._destroyFieldPickers();
    const view = this._getJobStatusView();
    view.show(job);
    this._contentContainer.replaceChildren(view.root);
  }


  /**
   * Compute insights for selected pages (supports multiple pages)
   * @param {string[]} pageIds - Page IDs to analyze
   * @param {AbortSignal} [signal] - Abort signal for cancellation
   */
  async _computeInsights(pageIds, signal, sample = null) {
    const insights = {
      pages: [],
      totalCells: 0,
      categoricalSummaries: [],
      continuousSummaries: [],
      fieldSelectionMethod: 'default'
    };

    if (!Array.isArray(pageIds) || pageIds.length === 0) return insights;

    // Check abort before processing
    throwIfAborted(signal);

    // Get every requested page without silently dropping stale identities.
    const allPages = this.dataLayer.getPages();
    if (!Array.isArray(allPages)) {
      throw new TypeError('Quick Insights pages must be an array');
    }
    const pageMap = new Map(allPages.map(p => [p.id, p]));
    const validPageIds = [];

    for (const pageId of pageIds) {
      const page = pageMap.get(pageId);
      if (!page) {
        throw new Error(`Quick Insights page not found: ${pageId}`);
      }

      // A first pass reads each page's cells in the sample
      // (`createCellSample`), under the page's sample id.
      const cellCount = this.dataLayer.getCellCountForPageId(sample === null ? pageId : sample.pageId(pageId));
      if (!Number.isSafeInteger(cellCount) || cellCount < 0) {
        throw new TypeError(
          `Quick Insights page "${pageId}" cell count must be a non-negative safe integer`
        );
      }

      validPageIds.push(pageId);
      insights.pages.push({
        id: pageId,
        name: page.name,
        cellCount,
        groupCount: Array.isArray(page.highlightedGroups)
          ? page.highlightedGroups.length
          : 0
      });
      insights.totalCells += cellCount;
    }

    // Resolve available variables
    const allCatFields = this.dataLayer.getAvailableVariables('categorical_obs');
    const allContFields = this.dataLayer.getAvailableVariables('continuous_obs');
    if (!Array.isArray(allCatFields) || !Array.isArray(allContFields)) {
      throw new TypeError(
        'Quick Insights observation variable inventories must be arrays'
      );
    }

    const availableCatKeys = allCatFields.map(f => f.key);
    const availableContKeys = allContFields.map(f => f.key);

    insights.fieldSelectionMethod =
      (this._hasUserSelectedCategoricalObsFields || this._hasUserSelectedContinuousObsFields)
        ? 'manual'
        : 'default';

    // A chosen field the dataset no longer holds is left out (`_goneObsKeys` says it).
    const selectedCatKeys = this._shownObsKeys('categorical').filter(key => availableCatKeys.includes(key));
    const selectedContKeys = this._shownObsKeys('continuous').filter(key => availableContKeys.includes(key));
    const obsFields = [...selectedCatKeys, ...selectedContKeys];
    if (new Set(obsFields).size !== obsFields.length) {
      throw new Error(
        'Quick Insights observation fields must have one exact declared kind'
      );
    }

    if (obsFields.length === 0) {
      return insights;
    }

    // Check abort before starting bulk load
    throwIfAborted(signal);

    this._job?.step(`Reading ${obsFields.length} observation ${countNoun(obsFields.length, 'field')}`);
    const queryPageIds = sample === null ? validPageIds : sample.pageIds(validPageIds);
    const bulkData = await this.dataLayer.fetchBulkObsFields({
      pageIds: queryPageIds,
      obsFields,
      subsetPages: false,
      signal
    });
    this._job?.step('Summarizing');

    // Check abort after bulk load
    throwIfAborted(signal);

    if (
      bulkData === null ||
      typeof bulkData !== 'object' ||
      Array.isArray(bulkData) ||
      bulkData.fields === null ||
      typeof bulkData.fields !== 'object' ||
      Array.isArray(bulkData.fields) ||
      bulkData.pageData === null ||
      typeof bulkData.pageData !== 'object' ||
      Array.isArray(bulkData.pageData)
    ) {
      throw new TypeError(
        'Quick Insights bulk observation result must contain exact fields and pageData objects'
      );
    }

    for (const fieldKey of selectedCatKeys) {
      if (!Object.hasOwn(bulkData.fields, fieldKey)) {
        throw new Error(
          `Requested observation field "${fieldKey}" is missing from the bulk result`
        );
      }
      const fieldData = bulkData.fields[fieldKey];
      const summary = await this._summarizeCategoricalAcrossPages(fieldKey, fieldData, queryPageIds, bulkData.pageData, signal);
      if (summary) insights.categoricalSummaries.push(summary);
    }

    for (const fieldKey of selectedContKeys) {
      if (!Object.hasOwn(bulkData.fields, fieldKey)) {
        throw new Error(
          `Requested observation field "${fieldKey}" is missing from the bulk result`
        );
      }
      const fieldData = bulkData.fields[fieldKey];
      const summary = await this._summarizeContinuousAcrossPages(fieldKey, fieldData, queryPageIds, bulkData.pageData, signal);
      if (summary) insights.continuousSummaries.push(summary);
    }

    return insights;
  }

  /**
   * @param {ArrayLike<number>} counts
   * @param {number} k
   * @returns {{ index: number, count: number }[]}
   * @private
   */
  _topKFromCountsArray(counts, k) {
    /** @type {{ index: number, count: number }[]} */
    const top = [];
    for (let index = 0; index < counts.length; index++) {
      const count = counts[index];
      if (count === 0) continue;

      let insertAt = top.length;
      for (let i = 0; i < top.length; i++) {
        if (count > top[i].count) {
          insertAt = i;
          break;
        }
      }

      if (insertAt >= k) continue;
      top.splice(insertAt, 0, { index, count });
      if (top.length > k) top.length = k;
    }
    return top;
  }

  /**
   * Return the exact cell-index sequence for one requested page.
   * @private
   * @param {Record<string, { cellIndices: ArrayLike<number> }>} pageData
   * @param {string} pageId
   * @returns {ArrayLike<number>}
   */
  _requirePageCellIndices(pageData, pageId) {
    if (
      pageData === null ||
      typeof pageData !== 'object' ||
      Array.isArray(pageData) ||
      !Object.hasOwn(pageData, pageId)
    ) {
      throw new Error(
        `Quick Insights page data is missing requested page "${pageId}"`
      );
    }
    const cellIndices = pageData[pageId]?.cellIndices;
    if (
      !Array.isArray(cellIndices) &&
      !(ArrayBuffer.isView(cellIndices) && !(cellIndices instanceof DataView))
    ) {
      throw new TypeError(
        `Quick Insights page "${pageId}" cellIndices must be an array or typed array`
      );
    }
    return cellIndices;
  }

  /**
   * Summarize categorical data aggregated across all pages.
   * Prefers counting codes to avoid allocating per-cell strings.
   * @private
   * @param {string} fieldName
   * @param {any} fieldData
   * @param {string[]} pageIds
   * @param {Record<string, { cellIndices: number[] }>} pageData
   * @param {AbortSignal} [signal]
   * @returns {Promise<{ field: string, total: number, topCategories: { name: string, count: number, percent: number }[] } | null>}
   */
  async _summarizeCategoricalAcrossPages(fieldName, fieldData, pageIds, pageData, signal) {
    const categories = fieldData?.categories;
    const codes = fieldData?.codes;
    if (!isCategoricalCodes(codes) || !Array.isArray(categories)) {
      throw new TypeError(
        `Quick Insights categorical field "${fieldName}" requires ` +
        'categorical codes and categories'
      );
    }
    if (categories.length > MAX_CATEGORICAL_CATEGORIES) {
      throw new RangeError(
        `Quick Insights categorical field "${fieldName}" exceeds ` +
        `${formatCountOf(MAX_CATEGORICAL_CATEGORIES, 'category', 'categories')}`
      );
    }

    // Missing cells are excluded: they are neither a category nor part of the
    // denominator the composition percentages are taken over. The pass walks
    // every selected cell on this thread, so it hands the event loop back
    // between slices of a large selection.
    const yieldIfSliceSpent = createSlicedYield();
    const missingCode = missingCategoryCode(codes);
    const counts = new Float64Array(categories.length);
    let total = 0;
    let iter = 0;
    for (const pageId of pageIds) {
      const cellIndices = this._requirePageCellIndices(pageData, pageId);
      for (let i = 0; i < cellIndices.length; i++) {
        const cellIdx = cellIndices[i];
        if (
          !Number.isSafeInteger(cellIdx) ||
          cellIdx < 0 ||
          cellIdx >= codes.length
        ) {
          throw new RangeError(
            `Cell index ${String(cellIdx)} is outside categorical field ` +
            `"${fieldName}" length ${codes.length}`
          );
        }
        const code = codes[cellIdx];
        if (code !== missingCode) {
          if (code >= categories.length) {
            throw new RangeError(
              `Category code ${code} for "${fieldName}" is outside ` +
              `${formatCountOf(categories.length, 'category', 'categories')}`
            );
          }
          counts[code]++;
          total++;
        }
        if ((++iter & 0x3fff) === 0) {
          throwIfAborted(signal);
          const pending = yieldIfSliceSpent();
          if (pending !== undefined) await pending;
        }
      }
    }

    throwIfAborted(signal);
    if (total === 0) return null;

    const top = this._topKFromCountsArray(counts, 5);
    return {
      field: fieldName,
      total,
      topCategories: top.map(({ index, count }) => ({
        name: categories[index],
        count,
        percent: (count / total) * 100
      }))
    };
  }

  /**
   * Summarize continuous data aggregated across all pages.
   * Uses the raw field array and exact page cell indices: Float32Array, or
   * Float64Array for a field kept exactly (an integer count past float32's
   * range of exact integers, as the reader gives `n_genes`).
   * @private
   * @param {string} fieldName
   * @param {{ values: Float32Array|Float64Array }} fieldData
   * @param {string[]} pageIds
   * @param {Record<string, { cellIndices: ArrayLike<number> }>} pageData
   * @param {AbortSignal} [signal]
   * @returns {Promise<{ field: string, count: number, missingCount: number, mean: number|null, median: number|null, min: number|null, max: number|null, std: number|null, q1: number|null, q3: number|null, approximate: false } | null>}
   */
  async _summarizeContinuousAcrossPages(fieldName, fieldData, pageIds, pageData, signal) {
    const rawValues = fieldData?.values;
    // Both passes walk every selected cell on this thread, so they hand the
    // event loop back between slices of a large selection.
    const yieldIfSliceSpent = createSlicedYield();
    // As the reader gives a continuous field (`BaseAnnDataAdapter`): float32 or float64:
    // a check for float32 alone would refuse a float64 field.
    if (!(rawValues instanceof Float32Array) && !(rawValues instanceof Float64Array)) {
      throw new TypeError(
        `Continuous field "${fieldName}" requires a Float32Array or Float64Array values payload`
      );
    }

    let count = 0;
    let missingCount = 0;
    let mean = 0;
    let m2 = 0;
    let min = Infinity;
    let max = -Infinity;
    let iter = 0;

    for (const pageId of pageIds) {
      const cellIndices = this._requirePageCellIndices(pageData, pageId);
      for (let i = 0; i < cellIndices.length; i++) {
        const cellIdx = cellIndices[i];
        if (
          !Number.isSafeInteger(cellIdx) ||
          cellIdx < 0 ||
          cellIdx >= rawValues.length
        ) {
          throw new RangeError(
            `Cell index ${String(cellIdx)} is outside continuous field ` +
            `"${fieldName}" length ${rawValues.length}`
          );
        }

        const value = rawValues[cellIdx];
        if (Number.isNaN(value)) {
          missingCount++;
        } else {
          if (!Number.isFinite(value)) {
            throw new TypeError(
              `Continuous field "${fieldName}" contains non-finite value ` +
              `${String(value)} at cell ${cellIdx}`
            );
          }

          count++;
          const delta = value - mean;
          mean += delta / count;
          m2 += delta * (value - mean);
          if (value < min) min = value;
          if (value > max) max = value;
        }

        if ((++iter & 0x3fff) === 0) {
          throwIfAborted(signal);
          const pending = yieldIfSliceSpent();
          if (pending !== undefined) await pending;
        }
      }
    }

    throwIfAborted(signal);
    if (count === 0 && missingCount === 0) return null;
    if (count === 0) {
      return {
        field: fieldName,
        count,
        missingCount,
        mean: null,
        median: null,
        min: null,
        max: null,
        std: null,
        q1: null,
        q3: null,
        approximate: false
      };
    }

    const finite = new Float32Array(count);
    let finiteIndex = 0;
    iter = 0;
    for (const pageId of pageIds) {
      const cellIndices = this._requirePageCellIndices(pageData, pageId);
      for (let i = 0; i < cellIndices.length; i++) {
        const value = rawValues[cellIndices[i]];
        if (!Number.isNaN(value)) {
          finite[finiteIndex++] = value;
        }
        if ((++iter & 0x3fff) === 0) {
          throwIfAborted(signal);
          const pending = yieldIfSliceSpent();
          if (pending !== undefined) await pending;
        }
      }
    }
    throwIfAborted(signal);

    // Four positions of the ascending order, selected in linear time — the
    // same numbers a sorted copy holds there.
    // A large selection is handed to an analysis worker (the copy is
    // transferred, not cloned).
    const middle = Math.floor(count / 2);
    const positions = [
      count % 2 === 0 ? middle - 1 : middle,
      middle,
      Math.floor(count * 0.25),
      Math.floor(count * 0.75)
    ];
    let selected;
    if (count >= ORDER_STATISTICS_WORKER_MIN) {
      const manager = getComputeManager();
      await manager.init();
      ({ selected } = await manager.execute(
        OperationType.COMPUTE_ORDER_STATISTICS,
        { values: finite, positions },
        { transfer: true, signal: signal ?? null }
      ));
    } else {
      selected = selectSorted(finite, positions);
    }
    const [lowerMiddle, upperMiddle, q1, q3] = selected;
    const median = count % 2 === 0
      ? (lowerMiddle + upperMiddle) / 2
      : upperMiddle;

    return {
      field: fieldName,
      count,
      missingCount,
      mean,
      median,
      min,
      max,
      std: Math.sqrt(m2 / count),
      q1,
      q3,
      approximate: false
    };
  }

  /**
   * Render initial state
   */
  _render() {
    if (!this._container) return;
    // Use classList.add to preserve original classes (e.g., analysis-mode-content)
    this._container.classList.add('quick-insights-panel');
    this._container.innerHTML = '';

    // Chosen fields the dataset no longer holds are said here, above what the others show.
    this._container.appendChild(this._getGoneLine().root);
    this._syncGoneLine();

    // Create content container for insights
    this._contentContainer = document.createElement('div');
    this._contentContainer.className = 'quick-insights-content';
    this._container.appendChild(this._contentContainer);

    // Render the collapsible page selector at the bottom
    this._renderPageSelectorSection();

    // Trigger initial update
    this._triggerUpdate();
  }

  /**
   * Render computed insights
   */
  _renderInsights(insights) {
    this._setBusy(false);
    if (!this._contentContainer) return;

    // Validate insights object
    if (!insights || !Array.isArray(insights.pages)) {
      debugWarn('QuickInsights', 'Invalid insights object');
      this._renderEmpty();
      return;
    }

    // Handle empty pages gracefully
    if (insights.pages.length === 0) {
      this._renderEmpty();
      return;
    }

    // Final safety check - verify container still exists (could be destroyed during async)
    if (!this._contentContainer || !this._contentContainer.parentNode) {
      debug('QuickInsights', 'Container no longer in DOM, skipping render');
      return;
    }

    this._destroyFieldPickers();
    this._contentContainer.innerHTML = '';

    // Page summary header
    const header = document.createElement('div');
    header.className = 'insights-header';

    try {
      const summary = document.createElement('div');
      summary.className = 'insights-summary';

      if (insights.pages.length === 1) {
        const page = insights.pages[0];
        const strong = document.createElement('strong');
        strong.textContent = page?.name || 'Page';
        summary.appendChild(strong);
        summary.appendChild(document.createTextNode(`: ${formatCells(insights.totalCells || 0)}`));
      } else {
        const strong = document.createElement('strong');
        strong.textContent = `${formatCountOf(insights.pages.length, 'page')}`;
        summary.appendChild(strong);
        summary.appendChild(document.createTextNode(`: ${formatCells(insights.totalCells || 0)} total`));

        const pageNames = insights.pages.map(p => p?.name || '').join(', ');
        const pageList = document.createElement('div');
        pageList.className = 'insights-page-list';
        pageList.title = pageNames;
        pageList.textContent = pageNames;
        summary.appendChild(pageList);
      }

      header.appendChild(summary);
      this._contentContainer.appendChild(header);
    } catch (err) {
      debugWarn('QuickInsights', 'Error rendering header:', err);
    }

    try {
      this._renderStandardInsights(insights);
    } catch (err) {
      console.error('[QuickInsights] Error rendering insights content:', err);
    }
  }

  /**
   * Render insights with aggregated stats
   */
  _renderStandardInsights(insights) {
    if (!this._contentContainer) return;

    // Safety check for insights object
    if (!insights || !insights.pages) {
      debugWarn('QuickInsights', 'Invalid insights for standard render');
      return;
    }

    const catItems = this._getObsVariableItems('categorical_obs');
    const contItems = this._getObsVariableItems('continuous_obs');

    // =========================================================================
    // COMPOSITION (categorical obs)
    // =========================================================================
    const catSection = document.createElement('div');
    catSection.className = 'insights-section';

    const catTitle = document.createElement('div');
    catTitle.className = 'insights-section-title';

    const catPicker = createMultiSelectDropdown({
      id: `${this._uiId}-composition-fields`,
      buttonLabel: 'Choose composition fields',
      title: 'Composition fields',
      items: catItems,
      selectedKeys: this._shownObsKeys('categorical').filter(key => this._hasField('categorical_obs', key)),
      maxListHeight: 240,
      onApply: (keys) => {
        this._applyCategoricalSelection(keys);
        this._cache.clear();
        this.updateForSelectedPages();
        // A person's choice of fields: a step (`analysis.quick.set`).
        this._recordPersonChange('fields', { categorical: [...this._selectedCategoricalObsKeys] });
      }
    });
    this._fieldPickers.categorical = catPicker;
    catTitle.appendChild(catPicker.element);

    const catTitleText = document.createElement('span');
    catTitleText.className = 'insights-section-title-text';
    catTitleText.textContent = 'Composition';
    catTitle.appendChild(catTitleText);

    catSection.appendChild(catTitle);

    if (!insights.categoricalSummaries || insights.categoricalSummaries.length === 0) {
      catSection.appendChild(createEmptyState(
        this._shownObsKeys('categorical').length === 0
          ? 'No composition fields selected.'
          : 'No composition data available.'
      ));
    } else {
      for (const summary of insights.categoricalSummaries) {
        const fieldDiv = document.createElement('div');
        fieldDiv.className = 'insights-field';

        const fieldHeader = document.createElement('div');
        fieldHeader.className = 'insights-field-header';
        fieldHeader.textContent = summary.field;
        fieldDiv.appendChild(fieldHeader);

        const pageRow = document.createElement('div');
        pageRow.className = 'insights-page-row';

        const barContainer = document.createElement('div');
        barContainer.className = 'insights-bar-container';

        // Create stacked bar
        let cumPercent = 0;
        for (const cat of summary.topCategories) {
          const segment = document.createElement('div');
          segment.className = 'insights-bar-segment';
          segment.style.width = `${cat.percent}%`;
          segment.style.left = `${cumPercent}%`;
          segment.title = `${cat.name}: ${formatPercent(cat.percent, 1)}`;
          cumPercent += cat.percent;
          barContainer.appendChild(segment);
        }

        pageRow.appendChild(barContainer);

        // Show top 3 category labels
        const labels = document.createElement('div');
        labels.className = 'insights-category-labels';
        for (const c of summary.topCategories.slice(0, 3)) {
          const span = document.createElement('span');
          span.className = 'cat-label';
          span.textContent = `${c.name} ${formatPercent(c.percent, 1)}`;
          labels.appendChild(span);
        }
        pageRow.appendChild(labels);

        fieldDiv.appendChild(pageRow);
        catSection.appendChild(fieldDiv);
      }
    }

    this._contentContainer.appendChild(catSection);

    // =========================================================================
    // STATISTICS (continuous obs)
    // =========================================================================
    const contSection = document.createElement('div');
    contSection.className = 'insights-section';

    const contTitle = document.createElement('div');
    contTitle.className = 'insights-section-title';

    const contPicker = createMultiSelectDropdown({
      id: `${this._uiId}-statistics-fields`,
      buttonLabel: 'Choose statistics fields',
      title: 'Statistics fields',
      items: contItems,
      selectedKeys: this._shownObsKeys('continuous').filter(key => this._hasField('continuous_obs', key)),
      maxListHeight: 240,
      onApply: (keys) => {
        this._applyContinuousSelection(keys);
        this._cache.clear();
        this.updateForSelectedPages();
        this._recordPersonChange('fields', { continuous: [...this._selectedContinuousObsKeys] });
      }
    });
    this._fieldPickers.continuous = contPicker;
    contTitle.appendChild(contPicker.element);

    const contTitleText = document.createElement('span');
    contTitleText.className = 'insights-section-title-text';
    contTitleText.textContent = 'Statistics';
    contTitle.appendChild(contTitleText);

    contSection.appendChild(contTitle);

    if (!insights.continuousSummaries || insights.continuousSummaries.length === 0) {
      contSection.appendChild(createEmptyState(
        this._shownObsKeys('continuous').length === 0
          ? 'No statistics fields selected.'
          : 'No statistics data available.'
      ));
    } else {
      const table = document.createElement('table');
      table.className = 'insights-stats-table';

      const thead = document.createElement('thead');
      thead.innerHTML = `
        <tr>
          <th>Field</th>
          <th>Mean</th>
          <th>Median</th>
          <th title="Population standard deviation: divided by n, as numpy.std">Pop. SD</th>
        </tr>
      `;
      table.appendChild(thead);

      const tbody = document.createElement('tbody');
      for (const summary of insights.continuousSummaries) {
        const row = document.createElement('tr');

        const fieldCell = document.createElement('td');
        fieldCell.textContent = String(summary?.field ?? '');
        row.appendChild(fieldCell);

        const meanCell = document.createElement('td');
        meanCell.textContent = Number.isFinite(summary?.mean) ? formatSignificant(summary.mean) : 'N/A';
        row.appendChild(meanCell);

        const medianCell = document.createElement('td');
        medianCell.textContent = Number.isFinite(summary?.median) ? formatSignificant(summary.median) : 'N/A';
        row.appendChild(medianCell);

        const stdCell = document.createElement('td');
        stdCell.textContent = Number.isFinite(summary?.std) ? formatSignificant(summary.std) : 'N/A';
        row.appendChild(stdCell);

        tbody.appendChild(row);
      }
      table.appendChild(tbody);

      contSection.appendChild(table);
    }

    this._contentContainer.appendChild(contSection);
  }

  /**
   * Render the collapsible page selector section at the bottom of the panel.
   * @private
   */
  _renderPageSelectorSection() {
    if (!this._container) return;

    // Cleanup previous page selector
    this._destroyPageSelector();

    // Note: We render the section even when there are no pages,
    // because the Dynamic tab should always be available and pages may be added later.

    const { root: section, content } = createDisclosure({
      title: 'Page selection',
      description: this._describePageMode(),
      expanded: this._pageSelectorExpanded,
      onToggle: expanded => {
        this._pageSelectorExpanded = expanded;
      },
      className: 'disclosure-inline insights-page-selector-section'
    });

    // Create page selector container inside content
    this._pageSelectorContainer = document.createElement('div');
    this._pageSelectorContainer.className = 'insights-page-selector-container';
    content.appendChild(this._pageSelectorContainer);

    // Initialize the shared PageSelectorComponent with Dynamic mode
    this._initPageSelectorComponent();

    this._container.appendChild(section);
  }

  /**
   * Initialize the PageSelectorComponent with Dynamic mode support
   * Uses the shared component for DRY code with Detailed/Correlation modes
   * @private
   */
  _initPageSelectorComponent() {
    if (!this._pageSelectorContainer) return;

    // Destroy previous page selector instance (but keep the container reference)
    if (this._pageSelector) {
      this._pageSelector.destroy();
      this._pageSelector = null;
    }

    // Create the shared PageSelectorComponent with Dynamic mode enabled
    this._pageSelector = new PageSelectorComponent({
      dataLayer: this.dataLayer,
      container: this._pageSelectorContainer,

      // Enable Dynamic mode (unique to Quick Insights)
      supportsDynamicMode: true,
      initialDynamicMode: this._pageMode === PAGE_MODE.DYNAMIC,
      dynamicLabel: 'Dynamic',

      // Multi-select support
      allowMultiSelect: true,

      // Initial selection (for manual mode)
      initialSelection: this._manuallySelectedPages,

      // UI options
      showColorPicker: true,
      showCellCounts: true,
      showSelectAll: true,
      showHeader: false,   // Collapsible header already provides title/mode
      label: 'Pages to analyze',

      // Use dataLayer's cell count function for proper wildcard handling
      getCellCountForPageId: (pageId) => this.dataLayer.getCellCountForPageId?.(pageId) || 0,

      // Callbacks
      onSelectionChange: (pageIds, { byPerson }) => {
        this._handlePageChange(pageIds);
        // A page the selector let go as the pages changed is part of that change, not a step.
        if (byPerson) this._recordPersonChange('pages', { pageIds: [...(pageIds || [])] });
      },
      onModeChange: this._handleModeChange.bind(this),
      onColorChange: this._handlePageColorChange
    });
  }

  /**
   * Get page name by ID
   * @param {string} pageId - Page ID
   * @returns {string} Page name or ID
   * @private
   */
  _getPageName(pageId) {
    const pages = this.dataLayer.getPages();
    if (!Array.isArray(pages)) {
      throw new TypeError('Quick Insights pages must be an array');
    }
    const page = pages.find(candidate => candidate.id === pageId);
    if (!page) {
      throw new Error(`Quick Insights page not found: ${pageId}`);
    }
    if (typeof page.name !== 'string' || page.name.length === 0) {
      throw new TypeError(`Quick Insights page "${pageId}" requires a name`);
    }
    return page.name;
  }

  /**
   * Clear cache
   */
  clearCache() {
    this._cache.clear();
  }

  exportSettings() {
    const base = super.exportSettings();
    if (!this._pageSelector) {
      throw new Error('Quick Insights settings require an initialized page selector');
    }
    const pageSelectorState = this._pageSelector.exportState();
    if (
      typeof this._hasUserSelectedCategoricalObsFields !== 'boolean' ||
      typeof this._hasUserSelectedContinuousObsFields !== 'boolean'
    ) {
      throw new TypeError(
        'Quick Insights field selection flags must be booleans'
      );
    }

    return {
      ...base,
      selectedCategoricalObsKeys: [...this._selectedCategoricalObsKeys],
      selectedContinuousObsKeys: [...this._selectedContinuousObsKeys],
      hasUserSelectedCategoricalObsFields:
        this._hasUserSelectedCategoricalObsFields,
      hasUserSelectedContinuousObsFields:
        this._hasUserSelectedContinuousObsFields,
      // Page selection persistence (using component state format)
      pageSelectorState
    };
  }

  importSettings(settings) {
    this._requireExactSettingsKeys(
      settings,
      [
        'config',
        'hasUserSelectedCategoricalObsFields',
        'hasUserSelectedContinuousObsFields',
        'pageSelectorState',
        'selectedCategoricalObsKeys',
        'selectedContinuousObsKeys',
        'selectedPages'
      ],
      'Quick Insights settings'
    );
    const base = this._requireBaseSettings(settings);
    if (
      typeof settings.hasUserSelectedCategoricalObsFields !== 'boolean' ||
      typeof settings.hasUserSelectedContinuousObsFields !== 'boolean'
    ) {
      throw new TypeError('Quick Insights field selection flags must be booleans');
    }

    // The fields a state holds are put back as they are, whatever the dataset holds now.
    const categoricalKeys = this._requireSelectedKeys(settings.selectedCategoricalObsKeys, null, 'Categorical observation');
    const continuousKeys = this._requireSelectedKeys(settings.selectedContinuousObsKeys, null, 'Continuous observation');

    const state = settings.pageSelectorState;
    if (state === null || typeof state !== 'object' || Array.isArray(state)) {
      throw new TypeError('Quick Insights pageSelectorState must be an object');
    }
    const stateKeys = Object.keys(state).sort();
    const expectedStateKeys = ['customColors', 'mode', 'selectedPages'];
    if (
      stateKeys.length !== expectedStateKeys.length ||
      stateKeys.some((key, index) => key !== expectedStateKeys[index])
    ) {
      throw new TypeError(
        'Quick Insights pageSelectorState must contain exactly: ' +
        expectedStateKeys.join(', ')
      );
    }
    if (state.mode !== PAGE_MODE.DYNAMIC && state.mode !== PAGE_MODE.MANUAL) {
      throw new TypeError('Quick Insights page selector mode must be dynamic or manual');
    }
    if (!Array.isArray(state.selectedPages)) {
      throw new TypeError('Quick Insights selected pages must be an array');
    }
    if (!Array.isArray(state.customColors)) {
      throw new TypeError('Quick Insights custom colors must be an array');
    }

    const pages = this.dataLayer.getPages();
    if (!Array.isArray(pages)) {
      throw new TypeError('Quick Insights pages must be an array');
    }
    const availablePageIds = new Set(pages.map(page => page.id));
    const selectedPages = [];
    const seenPageIds = new Set();
    for (const pageId of state.selectedPages) {
      if (typeof pageId !== 'string' || pageId.length === 0) {
        throw new TypeError('Quick Insights page IDs must be non-empty strings');
      }
      if (!availablePageIds.has(pageId)) {
        throw new Error(`Quick Insights page not found: ${pageId}`);
      }
      if (this.dataLayer.getCellCountForPageId(pageId) === 0) {
        throw new RangeError(
          `Quick Insights page "${pageId}" has zero cells and cannot be selected`
        );
      }
      if (seenPageIds.has(pageId)) {
        throw new Error(`Quick Insights page "${pageId}" is selected more than once`);
      }
      seenPageIds.add(pageId);
      selectedPages.push(pageId);
    }

    const customColors = [];
    const seenColorPageIds = new Set();
    for (const entry of state.customColors) {
      if (
        !Array.isArray(entry) ||
        entry.length !== 2 ||
        typeof entry[0] !== 'string' ||
        entry[0].length === 0 ||
        typeof entry[1] !== 'string' ||
        !isHexColor(entry[1])
      ) {
        throw new TypeError(
          'Quick Insights custom colors must contain [pageId, color] string pairs'
        );
      }
      const [pageId, color] = entry;
      if (!availablePageIds.has(pageId)) {
        throw new Error(`Quick Insights color page not found: ${pageId}`);
      }
      if (seenColorPageIds.has(pageId)) {
        throw new Error(`Quick Insights page "${pageId}" has more than one custom color`);
      }
      seenColorPageIds.add(pageId);
      customColors.push([pageId, color]);
    }
    if (state.mode === PAGE_MODE.DYNAMIC && selectedPages.length !== 0) {
      throw new TypeError(
        'Quick Insights dynamic mode must not contain manually selected pages'
      );
    }
    if (state.mode === PAGE_MODE.MANUAL && selectedPages.length === 0) {
      throw new TypeError(
        'Quick Insights manual mode requires at least one selected page'
      );
    }

    if (!this._pageSelector) {
      throw new Error('Quick Insights settings require an initialized page selector');
    }

    this._applyBaseSettings(base);
    this._selectedCategoricalObsKeys = categoricalKeys;
    this._selectedContinuousObsKeys = continuousKeys;
    this._hasUserSelectedCategoricalObsFields =
      settings.hasUserSelectedCategoricalObsFields;
    this._hasUserSelectedContinuousObsFields =
      settings.hasUserSelectedContinuousObsFields;
    this._pageMode = state.mode;
    this._manuallySelectedPages = [...selectedPages];
    this._pageSelector.importState({
      mode: state.mode,
      selectedPages,
      customColors
    });
    this._syncGoneLine();
  }

  /**
   * Destroy and cleanup
   * @override
   */
  destroy() {
    if (this._destroyPromise != null) return this._destroyPromise;
    this._isDestroyed = true;
    const errors = [];
    const run = operation => {
      try {
        operation();
      } catch (error) {
        errors.push(error);
      }
    };
    run(() => this._beginUpdateIntent());
    run(() => this._setBusy(false));

    // Clear cache
    run(() => this._cache.clear());

    run(() => this._destroyFieldPickers());
    run(() => this._destroyPageSelector());
    run(() => {
      this._visibilityGate?.destroy();
      this._visibilityGate = null;
    });

    const parentTask = super.destroy();
    if (errors.length === 0) {
      this._destroyPromise = parentTask;
      return parentTask;
    }
    const destruction = Promise.resolve(parentTask).then(
      () => {
        if (errors.length === 1) throw errors[0];
        throw new AggregateError(errors, 'Quick Insights cleanup failed');
      },
      parentError => {
        throw new AggregateError(
          [...errors, parentError],
          'Quick Insights cleanup failed'
        );
      }
    );
    this._destroyPromise = destruction;
    void destruction.catch(() => {});
    return destruction;
  }
}

/**
 * Create a Quick Insights instance
 */
export function createQuickInsights(options) {
  const insights = new QuickInsights(options);
  insights.init();
  return insights;
}

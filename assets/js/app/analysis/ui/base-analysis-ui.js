/**
 * BaseAnalysisUI - Abstract Base Class for Analysis UI Components
 *
 * Provides common functionality shared by all analysis UI modes:
 * - Container initialization
 * - Notification integration
 * - Page change handling
 * - Modal management
 * - Export functionality (PNG, SVG, CSV)
 * - Cleanup and lifecycle management
 * - Page requirements validation system
 *
 * All analysis UIs (Detailed, Quick, Advanced, Correlation, DE, Signature)
 * should extend this class and implement the abstract methods.
 *
 * REQUIREMENTS SYSTEM:
 * - Subclasses can define static getRequirements() to specify page and data
 *   constraints
 * - Use validateRequirements() to check if requirements are met
 * - Use getRequirementText() to get human-readable requirement description
 *
 * @example
 * class MyAnalysisUI extends BaseAnalysisUI {
 *   static getRequirements() {
 *     return { minPages: 2, maxPages: 2, description: 'Select exactly 2 pages' };
 *   }
 *
 *   constructor(options) {
 *     super(options);
 *     // Additional initialization
 *   }
 *
 *   _render() {
 *     // Build this mode's own controls and preview containers, then call
 *     // _renderControls(). Selector components are constructed by the
 *     // subclass that owns them, not by this base class.
 *   }
 * }
 */

import { createVisibilityGatedRender, isPanelShown } from '../../ui/core/visibility-gate.js';
import { pressEnded, pressUnderWay } from '../../ui/core/press-hold.js';
import { notices } from '../../../utils/notices.js';
import {
  validatePageRequirements,
  getRequirementText
} from '../shared/analysis-utils.js';
import { getComputeManager } from '../operations/compute-manager.js';
import { OperationType } from '../operations/operations.js';
import {
  joinPerCellCSV,
  pageInOriginalOrder,
  perCellCSVHeader,
  splitPerCellRows
} from '../operations/csv-export.js';
import { analysisWorkerCount } from '../shared/performance-config.js';
import { selectablePageIdSet } from '../shared/page-derivation-utils.js';
import { closeModal } from './components/modal.js';
import { createControlScope } from './components/control-accessibility.js';
import { purgePlot } from '../plots/plotly-loader.js';
import { CancellableJob, createRequestIdTracker } from '../../jobs/cancellable-job.js';
import { isCancellation, onAbort, throwIfAborted } from '../../../utils/abort.js';
import { createJobStatusView } from '../../jobs/job-status-view.js';
import { createStatusLine } from '../../ui/components/controls.js';
import { createResultLine, mostPressingTone } from './components/result-line.js';
import { describeCellsUsed } from '../shared/progressive-cells.js';
import { describeOpenCellChoice } from '../shared/open-cell-choice.js';
import { revealGeneReadControl } from '../../ui/modules/gene-read-control.js';
import { isPlainRecord, requireExactKeys } from '../../../utils/exact-record.js';
import { failureDetails, joinFailure, sayFailure } from '../../../utils/errors.js';
import { noDatasetOpenTo } from '../../../words/no-dataset.js';
import { debounce } from '../../../utils/debounce.js';
import { formatCountOf } from '../../../utils/format-units.js';
import { promiseWithResolvers } from '../../../utils/promise-resolvers.js';
import { listNames, plainSentence } from '../../actions/targets/names.js';

/**
 * A per-cell CSV file written by the analysis workers (operations/csv-export.js),
 * so the main thread neither builds nor holds its text: the rows are split
 * into consecutive ranges, one per worker, each written as a Blob, and the
 * Blobs are joined after the header. The bytes are those of writing every row
 * in order.
 *
 * `cell_index` is the cell's original position (its row in the dataset in
 * its original order), as every export and the notebook name a cell, and each
 * page's rows ascend by it: the open cells' positions inside the app are
 * translated by `identity` (`pageInOriginalOrder`), so a subsample, or a file
 * stored in priority order, joins back to the right rows in the dataset's order.
 *
 * @param {'page-data'|'signature-scores'} layout
 * @param {Array<{pageName: string, values: ArrayLike<unknown>, cellIndices?: ArrayLike<number>, categories?: string[], missingCode?: number}>} pageData
 * @param {string} column - 'page-data': the value column's name; 'signature-scores': `page` or `group` (`perCellCSVHeader`)
 * @param {import('../../../data/cell-identity.js').CellIdentity} identity - The open dataset's cells
 * @returns {Promise<Blob>}
 */
export async function writePerCellCSV(layout, pageData, column, identity) {
  const header = perCellCSVHeader(layout, column);
  const pages = pageData.map(pd => {
    const { values, cellIndices } = pageInOriginalOrder(pd, identity);
    return {
      pageName: pd.pageName,
      values,
      cellIndices,
      setName: pd.setName ?? null,
      categories: pd.categories ?? null,
      missingCode: pd.missingCode ?? null
    };
  });
  const manager = getComputeManager();
  const ranges = splitPerCellRows(pages, analysisWorkerCount());
  const parts = await Promise.all(ranges.map(range => manager.execute(
    OperationType.COMPUTE_CSV_EXPORT,
    { layout, pages: range },
    // Each range's slices are its own copies.
    { transfer: true }
  )));
  return joinPerCellCSV(header, parts.map(part => part.rows));
}

function cloneSettings(value) {
  return structuredClone(value);
}

function requirePageIds(pageIds, label) {
  if (!Array.isArray(pageIds)) {
    throw new TypeError(`${label} must be an array`);
  }
  const seen = new Set();
  for (const pageId of pageIds) {
    if (typeof pageId !== 'string' || pageId.length === 0) {
      throw new TypeError(`${label} must contain non-empty string page IDs`);
    }
    if (seen.has(pageId)) {
      throw new TypeError(`${label} contains duplicate page ID "${pageId}"`);
    }
    seen.add(pageId);
  }
}

function requireAnalysisConfig(config) {
  requireExactKeys(
    config,
    ['dataSource', 'pages', 'plotOptions', 'plotType'],
    'Analysis config'
  );
  requireExactKeys(
    config.dataSource,
    ['type', 'variable'],
    'Analysis config dataSource'
  );
  const allowedTypes = new Set([
    '',
    'categorical_obs',
    'continuous_obs',
    'gene_expression'
  ]);
  if (
    typeof config.dataSource.type !== 'string' ||
    !allowedTypes.has(config.dataSource.type)
  ) {
    throw new TypeError('Analysis config dataSource.type is unsupported');
  }
  if (typeof config.dataSource.variable !== 'string') {
    throw new TypeError('Analysis config dataSource.variable must be a string');
  }
  if (
    (config.dataSource.type.length === 0) !==
    (config.dataSource.variable.length === 0)
  ) {
    throw new TypeError(
      'Analysis config dataSource type and variable must both be empty or both be selected'
    );
  }
  requirePageIds(config.pages, 'Analysis config pages');
  if (typeof config.plotType !== 'string') {
    throw new TypeError('Analysis config plotType must be a string');
  }
  if (!isPlainRecord(config.plotOptions)) {
    throw new TypeError('Analysis config plotOptions must be an object');
  }
}

function requireMatchingPages(selectedPages, configPages) {
  if (
    selectedPages.length !== configPages.length ||
    selectedPages.some((pageId, index) => pageId !== configPages[index])
  ) {
    throw new TypeError(
      'Analysis settings selectedPages must exactly match config.pages'
    );
  }
}

/**
 * Outstanding busy claims per region. A region can be owned by more than one
 * render at once (a sidebar preview and the expanded view of the same result,
 * or a superseded run that has not unwound yet), so `aria-busy` is published
 * from a count rather than by whichever owner wrote last.
 *
 * @type {WeakMap<Element, number>}
 */
const busyClaimCounts = new WeakMap();

function publishBusyClaims(region) {
  if ((busyClaimCounts.get(region) ?? 0) > 0) {
    region.setAttribute('aria-busy', 'true');
  } else {
    region.removeAttribute('aria-busy');
  }
}

function combineLifecycleErrors(errors, message) {
  const present = [...new Set(errors.filter(Boolean))];
  if (present.length === 0) return null;
  if (present.length === 1) return present[0];
  return new AggregateError(present, message);
}

/**
 * Abstract base class for all analysis UI components
 */
export class BaseAnalysisUI {
  /**
   * @param {Object} options
   * @param {Object} options.comparisonModule - Reference to main comparison module
   * @param {Object} options.dataLayer - Enhanced data layer
   * @param {Function} [options.onConfigChange] - Callback when config changes
   */
  constructor(options) {
    this.comparisonModule = options.comparisonModule;
    this.dataLayer = options.dataLayer;
    this.onConfigChange = options.onConfigChange;
    this._instanceId = options.instanceId || '';

    // Every element id this UI generates is prefixed with this scope. The
    // sidebar panel and each floating copy of the same analysis mode are
    // separate instances, so without it they emit the same ids and a
    // `<label for>` in one panel resolves to the control in the other.
    this._controlScope = createControlScope(
      this._instanceId.length > 0 ? this._instanceId : 'analysis'
    );

    this._notifications = notices;

    // UI containers
    this._container = null;
    this._controlsContainer = null;
    this._previewContainer = null;
    this._actionsContainer = null;

    // Modal reference
    this._modal = null;
    // The plot panel of an analysis that draws a plot (its subclass makes it); null for one that draws none.
    /** @type {ReturnType<typeof import('./components/plot-panel.js').createPlotPanel>|null} */
    this._plotPanel = null;

    // Selected pages - UNIFIED across all analysis types
    this._selectedPages = [];
    // Whether the pages are the analysis's own (a person's, an action's, a
    // restored value's, even none): a redraw then shows exactly them. Until
    // then a page selector shows its default (`_pageSelectionToShow`).
    this._pagesChosen = false;

    // Current analysis configuration (pages mirrored from _selectedPages).
    this._currentConfig = {
      dataSource: {
        type: '',
        variable: ''
      },
      pages: [],
      plotType: '',
      plotOptions: {}
    };

    // Current data
    this._currentPageData = null;

    // Last analysis result
    this._lastResult = null;

    // Loading state
    this._isLoading = false;

    // Lifecycle guard (prevents async work from updating after teardown)
    this._isDestroyed = false;

    // One monotonic owner for analysis intent, computation, and publication.
    // A request that computes runs as a cancellable job (`_startAnalysisJob`)
    // whose signal stops its reads and worker tasks; invalidating the request
    // cancels the job.
    this._analysisRequestTracker = createRequestIdTracker();
    /** @type {ReturnType<typeof createJobStatusView>|null} */
    this._jobStatus = null;
    /** @type {CancellableJob|null} The job the status view shows */
    this._shownJob = null;
    // What the result line says (`_renderResultLine`): the cells the shown
    // result used, the gene sample it read genes for and how the open cells
    // were chosen, what the analysis says of it, and whether it is stale.
    this._resultLine = null;
    this._cellsUsed = null;
    this._cellsUsedGenes = null;
    this._cellChoice = null;
    this._resultSummary = null;
    this._resultStale = null;
    this._activeAnalysisRequestId = null;
    this._analysisInvalidationOwner = null;
    this._interactiveTasks = new Set();
    this._interactiveFailures = [];
    this._baseDestroyPromise = null;

    // Release functions for level-triggered `_setBusy()` claims, per region.
    this._busyReleases = new Map();

    // Highlight changes run through a visibility gate: while the panel's
    // section or window is collapsed, or the sidebar is hidden, the change is
    // recorded and applied once when the panel is shown again.
    this._highlightGate = null;
  }

  // ===========================================================================
  // Requirements System
  // ===========================================================================

  /**
   * Get page requirements for this analysis type (override in subclass)
   * @static
   * @returns {{ minPages?: number, maxPages?: number, description?: string, geneExpression?: boolean }|null}
   */
  static getRequirements() {
    return null; // No requirements by default
  }

  /**
   * Validate this analysis type's requirements: the data it is built on, then
   * the current page selection.
   * @param {string[]} pageIds - Page IDs to validate
   * @returns {{ valid: boolean, error?: string }}
   */
  validateRequirements(pageIds) {
    const data = this.validateDataRequirements();
    if (!data.valid) return data;
    const requirements = this.constructor.getRequirements();
    if (!requirements) return { valid: true };
    return validatePageRequirements(pageIds, requirements);
  }

  /**
   * Validate the data this analysis type is built on, whatever the pages.
   * None publishes no genes, and a dataset may be exported without them; a
   * mode built on gene expression then has no form to offer or copy.
   * @returns {{ valid: boolean, error?: string }}
   */
  validateDataRequirements() {
    // Nothing to analyze: said as such, never as a missing kind of data
    // ("Requires gene expression data." with no dataset open).
    if (!(this.dataLayer.state.pointCount > 0)) {
      return { valid: false, noDataset: true, error: noDatasetOpenTo('analyze it') };
    }
    const requirements = this.constructor.getRequirements();
    if (requirements?.geneExpression !== true) return { valid: true };
    // A dataset just shown reads its genes after its first view
    // (`DataState.listPublishedGenes`): the form opens once they are read.
    if (this.dataLayer.state.areGenesPending()) {
      return { valid: false, pending: true, error: 'Reading the gene names… This analysis opens once they are read.' };
    }
    if (this.dataLayer.getAvailableVariables('gene_expression').length === 0) {
      const failure = this.dataLayer.state.getGeneListFailure();
      return {
        valid: false,
        error: failure === null
          ? 'Requires gene expression data.'
          : `${joinFailure(`The gene names could not be read`, sayFailure(failure))}`
      };
    }
    return { valid: true };
  }

  /**
   * The gene list was read after the first view (or could not be). Nothing
   * here lists genes itself: a gene selector of the controls lists them on
   * its own (`VariableSelector`), and a form is built again
   * (`FormBasedAnalysisUI.onGenesListed`).
   */
  onGenesListed() {}

  /**
   * A field was created, renamed, deleted, replaced under its key or had its
   * categories edited (`field:changed`). Each analysis follows it in its own
   * way: a form offers the fields there are now
   * (`FormBasedAnalysisUI.onFieldsChanged`), Quick and Detailed compute
   * again on them. None rewrites a setting that names a field the dataset no
   * longer holds: it is kept, said as such (`_goneText`), and the person's
   * to change.
   */
  onFieldsChanged() {}

  /**
   * Whether the open dataset has the variable `key` of `type`
   * (`categorical_obs`, `continuous_obs`, `gene_expression`): a setting may
   * name one it no longer holds (a computed column removed, a state put
   * back onto a dataset without it). One record found by its key, never the
   * whole inventory.
   * @param {string} type
   * @param {string} key
   * @returns {boolean}
   * @protected
   */
  _hasField(type, key) {
    return this.dataLayer.getVariableInfo(type, key) !== null;
  }

  /**
   * The one sentence that says settings name what the dataset no longer
   * holds: `"leiden" is no longer in this dataset.`
   * @param {string[]} names
   * @returns {string}
   * @protected
   */
  _goneText(names) {
    return `${plainSentence(listNames(names))} ${names.length === 1 ? 'is' : 'are'} no longer in this dataset.`;
  }

  /**
   * The same in the few words a status line has room for at any width of
   * the sidebar: `Group by: not in this dataset` after the control that
   * names it, `2 fields not in this dataset` after a count. The name itself
   * is in the control, which shows the value held, and in the sentence
   * behind the line (`_goneText`, its tooltip).
   * @param {{control: string}|{count: number}} what - The label of the one control that names it, or how many chosen fields do
   * @returns {string}
   * @protected
   */
  _goneWords(what) {
    return 'control' in what ? `${what.control}: not in this dataset` : `${formatCountOf(what.count, 'field')} not in this dataset`;
  }

  /**
   * The line that says a setting names what the dataset no longer holds, for
   * an analysis without a Run row (Quick, Detailed): created on first use,
   * empty until there is something to say, placed once beside the controls.
   * `set` takes the line's few words and the sentence behind them (its
   * tooltip), or nothing.
   * @returns {{root: HTMLParagraphElement, set: (words?: string, sentence?: string) => void}}
   * @protected
   */
  _getGoneLine() {
    if (this._goneLine == null) {
      const line = createStatusLine({ tone: 'warning' });
      line.root.classList.add('analysis-setting-gone');
      this._goneLine = {
        root: line.root,
        set: (words = '', sentence = '') => {
          line.set(words);
          if (sentence === '') line.root.removeAttribute('title');
          else line.root.title = sentence;
        },
      };
    }
    return this._goneLine;
  }

  /**
   * Get human-readable requirement text for this analysis type
   * @returns {string}
   */
  getRequirementText() {
    const requirements = this.constructor.getRequirements();
    if (!requirements) return 'No specific requirements';
    return getRequirementText(requirements);
  }

  // ===========================================================================
  // Abstract Methods (must be implemented by subclasses)
  // ===========================================================================

  /**
   * Render the complete UI structure
   * @abstract
   */
  _render() {
    throw new Error('_render() must be implemented by subclass');
  }

  /**
   * Render the control panel
   * @abstract
   */
  _renderControls() {
    throw new Error('_renderControls() must be implemented by subclass');
  }

  // ===========================================================================
  // Public API Methods
  // ===========================================================================

  /**
   * Initialize the analysis UI
   * @param {HTMLElement} container - Container for the UI
   */
  init(container) {
    this._isDestroyed = false;
    this._container = container;
    this._highlightGate?.destroy();
    this._highlightGate = createVisibilityGatedRender(
      container,
      () => this._applyHighlightChange()
    );
    this._render();

    if (this._selectedPages.length === 0) {
      const pages = this.dataLayer.getPages();
      const selectablePageIds = pages
        .filter(page => this.dataLayer.getCellCountForPageId(page.id) > 0)
        .map(page => page.id);
      this._selectedPages = selectablePageIds;
      this._currentConfig.pages = [...selectablePageIds];
    }
  }

  /**
   * Set configuration
   * @param {Object} config
   */
  setConfig(config) {
    requireAnalysisConfig(config);
    requireMatchingPages(this._selectedPages, config.pages);
    this._currentConfig = cloneSettings(config);
    this._renderControls();
    this._scheduleUpdate();
  }

  /**
   * Export a settings-only snapshot for cloning/copying.
   * Results (plots/data) are intentionally excluded.
   * @returns {{ selectedPages: string[], config: Object }}
   */
  exportSettings() {
    requirePageIds(this._selectedPages, 'Analysis selectedPages');
    this._requireAvailableSelectedPages(
      this._selectedPages,
      'Analysis selectedPages'
    );
    requireAnalysisConfig(this._currentConfig);
    requireMatchingPages(this._selectedPages, this._currentConfig.pages);
    return {
      selectedPages: [...this._selectedPages],
      config: cloneSettings(this._currentConfig)
    };
  }

  /**
   * Require the complete settings key set owned by a concrete subclass.
   * @param {unknown} settings
   * @param {string[]} expectedKeys
   * @param {string} label
   * @protected
   */
  _requireExactSettingsKeys(settings, expectedKeys, label) {
    requireExactKeys(settings, expectedKeys, label);
  }

  /**
   * Validate the settings fields owned by BaseAnalysisUI.
   * @param {unknown} settings
   * @returns {{ selectedPages: string[], config: Object }}
   * @protected
   */
  _requireBaseSettings(settings) {
    if (!isPlainRecord(settings)) {
      throw new TypeError('Analysis settings must be an object');
    }
    requirePageIds(settings.selectedPages, 'Analysis settings selectedPages');
    this._requireAvailableSelectedPages(
      settings.selectedPages,
      'Analysis settings selectedPages'
    );
    requireAnalysisConfig(settings.config);
    requireMatchingPages(settings.selectedPages, settings.config.pages);

    return {
      selectedPages: [...settings.selectedPages],
      config: cloneSettings(settings.config)
    };
  }

  /**
   * Apply settings after a concrete subclass validates its complete schema.
   * @param {{ selectedPages: string[], config: Object }} settings
   * @protected
   */
  _applyBaseSettings(settings) {
    this.onPageSelectionChange([...settings.selectedPages]);
    this.setConfig(cloneSettings(settings.config));
  }

  /**
   * Import a settings snapshot previously produced by exportSettings().
   * @param {{ selectedPages: string[], config: Object }} settings
   */
  importSettings(settings) {
    requireExactKeys(
      settings,
      ['config', 'selectedPages'],
      'Analysis settings'
    );
    this._applyBaseSettings(this._requireBaseSettings(settings));
  }

  /**
   * The current result for a session, or null. An analysis whose result is
   * recomputed from its settings when it is shown (Quick, Detailed) keeps no
   * result in a session; the analyses that are costly to rerun override this
   * (`shared/analysis-result-session.js`).
   * @returns {null|{kind: string, version: number, payload: unknown}}
   */
  exportResult() {
    return null;
  }

  /**
   * Restore a result written by `exportResult()`.
   * @param {null|Object} result
   * @returns {Promise<void>}
   */
  async importResult(result) {
    if (result !== null) {
      throw new TypeError(
        `${this.constructor.name} recomputes its result from its settings; ` +
        'a session result for it must be null'
      );
    }
  }

  /**
   * Restore the record of a result left out of a shared session
   * (`shared/analysis-result-session.js` `leftOutResultOf`). An analysis
   * that keeps no result in a session never had one left out.
   * @param {{kind: string, leftOut: true, provenance: Object|null}} _record
   * @returns {Promise<void>}
   */
  async importLeftOutResult(_record) {
    throw new TypeError(
      `${this.constructor.name} recomputes its result from its settings; ` +
      'a session cannot leave a result of it out'
    );
  }

  // ===========================================================================
  // Page/Highlight Change Handlers
  // ===========================================================================

  /**
   * Handle page selection change - UNIFIED METHOD
   * All analysis UIs should use this method for page change notifications.
   * This is the primary method called by AnalysisUIManager.
   * @param {string[]} pageIds - Selected page IDs
   * @param {{given?: boolean}} [options] - `given: false`: no pages were
   *   chosen (an empty shared selection only seeded, `AnalysisUIManager`); a
   *   page selector then shows its default.
   */
  onPageSelectionChange(pageIds, { given = true } = {}) {
    requirePageIds(pageIds, 'Analysis selectedPages');
    this._requireAvailableSelectedPages(pageIds, 'Analysis selectedPages');
    this._assignPages(pageIds, { given });
    this._renderControls();
    this._scheduleUpdate();
  }

  /**
   * The pages this analysis compares, given (by a person, an action, a
   * restored value, even none): its one record of them (`_selectedPages`,
   * mirrored in `_currentConfig.pages`), shown exactly by every redraw.
   * With `given: false` (no pages chosen) a redraw shows the selector's
   * default instead, which the analysis takes (`_adoptSelectorDefault`).
   * @param {string[]} pageIds
   * @param {{given?: boolean}} [options]
   * @protected
   */
  _assignPages(pageIds, { given = true } = {}) {
    this._selectedPages = [...pageIds];
    this._currentConfig.pages = this._selectedPages;
    this._pagesChosen = given;
  }

  /**
   * Let go of the selected pages `kept` refuses (a page removed, one with no
   * cell left), without drawing: for an analysis that is not the shown one
   * (`AnalysisUIManager._dropUnselectablePages`), whose own selection is what
   * a history step and a session keep of it.
   * @param {(pageId: string) => boolean} kept
   */
  dropPages(kept) {
    const pages = this._selectedPages.filter(kept);
    if (pages.length !== this._selectedPages.length) this._assignPages(pages, { given: this._pagesChosen });
  }

  /**
   * What a page selector made by a redraw shows: the pages given, exactly
   * (none included), or, for an analysis never given pages, undefined (the
   * selector's default, which the analysis then takes as its pages).
   * @returns {string[]|undefined}
   * @protected
   */
  _pageSelectionToShow() {
    return this._pagesChosen ? [...this._selectedPages] : undefined;
  }

  /**
   * After a redraw made a page selector: an analysis never given pages takes
   * the selector's default; one given pages keeps them (a redraw changes no
   * state).
   * @protected
   */
  _adoptSelectorDefault() {
    if (this._pagesChosen || this._pageSelector === null || this._pageSelector === undefined) return;
    this._selectedPages = this._pageSelector.getSelectedPages();
    this._currentConfig.pages = [...this._selectedPages];
  }

  /**
   * Get the currently selected page IDs
   * @returns {string[]}
   */
  getSelectedPages() {
    return [...this._selectedPages];
  }

  /**
   * Require selected pages to exist in the current UI inventory and contain
   * cells.
   *
   * The inventory is the shared selectable domain, not this mode's own view of
   * it. `AnalysisUIManager` hands the same selection to whichever mode becomes
   * active, so a mode that answered from its page selector — or, when it owns
   * none, from the base pages alone — would refuse a page the manager had
   * already accepted.
   *
   * @param {string[]} pageIds
   * @param {string} label
   * @protected
   */
  _requireAvailableSelectedPages(pageIds, label) {
    const pages = this.dataLayer.getPages();
    if (!Array.isArray(pages)) {
      throw new TypeError('Analysis page inventory must be an array');
    }
    const availablePageIds = selectablePageIdSet(pages);
    for (const pageId of pageIds) {
      if (!availablePageIds.has(pageId)) {
        throw new Error(`${label} page "${pageId}" was not found`);
      }
      if (this.dataLayer.getCellCountForPageId(pageId) === 0) {
        throw new RangeError(
          `${label} page "${pageId}" has zero cells and cannot be selected`
        );
      }
    }
  }

  /**
   * Update when highlights change (cells added/removed from pages)
   */
  onHighlightChanged() {
    this._applyHighlightChangeWhenShown();
  }

  /**
   * Apply a highlight change now if the panel is shown; otherwise record it.
   * Recounting and re-running for a panel nobody can see is deferred until it
   * is shown (see `onVisibilityChanged`).
   * @protected
   */
  _applyHighlightChangeWhenShown() {
    if (this._highlightGate === null) {
      this._applyHighlightChange();
      return;
    }
    this._highlightGate.request();
  }

  /**
   * Bring a shown panel up to date with the current highlights.
   * @protected
   */
  _applyHighlightChange() {
    this._updatePageSelectorCounts();

    if (this._selectedPages.length > 0 && this._currentConfig.dataSource.variable) {
      this._scheduleUpdate();
    }
  }

  /**
   * The name its plot's image and table files are written under, without
   * extension (its plot panel's, as its PNG, SVG and CSV buttons write
   * them); null for an analysis that draws no plot.
   * @returns {string|null}
   */
  plotFileName() {
    return this._plotPanel?.fileName() ?? null;
  }

  /**
   * Get the last analysis result
   * @returns {Object|null}
   */
  getLastResult() {
    return this._lastResult;
  }

  /**
   * Check if analysis is currently loading
   * @returns {boolean}
   */
  isLoading() {
    return this._isLoading;
  }

  /** Whether a run of this analysis is under way (its job). */
  isRunning() {
    return this._shownJob?.running === true;
  }

  /**
   * Stop the run under way, as its Cancel does; whether one was running.
   * @returns {boolean}
   */
  cancelRun() {
    const job = this._shownJob ?? null;
    if (job === null || !job.running) return false;
    job.cancel();
    return true;
  }

  /**
   * A change the person made in this analysis (its pages, its options, a
   * run, `kind`): the comparison module records it as the matching action's
   * step (`analysis/actions.js`). A change an action made is recorded by the
   * dispatcher instead, so the action paths never call this.
   *
   * @param {'pages'|'set'|'run'|'view'} kind - 'view': how it is shown (`analysis.view.set`)
   * @param {Object} detail
   * @protected
   */
  _recordPersonChange(kind, detail) {
    // Observed now, recorded once what the change set off has settled (a
    // display option redraws the shown result, a choice runs the analysis
    // after its delay), so one step holds all of it and nothing changes
    // after it; the history knows it is under way meanwhile.
    this.comparisonModule?.recordAnalysisChange?.(this, kind, detail, { after: this.whenSettled() });
  }

  /**
   * Whether this analysis is laid out where a person sees it: its plots can
   * draw (a plot waits for a laid-out place, `shared/plot-render-slot.js`).
   * Not when its row, its section or the sidebar is closed, or its window
   * folded.
   * @returns {boolean}
   */
  isShown() {
    const root = this._container;
    return root != null && root.isConnected === true && root.getClientRects().length > 0 && root.clientWidth > 0;
  }

  /**
   * Resolves once this analysis's interactive work has settled (a display
   * redraw, a re-cluster: `_trackInteractiveTask`), work started meanwhile
   * included. Work started in the same turn as the call is waited for too.
   *
   * `signal`: what stops the change that waits (an action's Stop).
   * When it aborts, the work under way is stopped (`_stopInteractiveWork`:
   * its run's job canceled, an update still in its delay dropped), and once
   * that work has ended the wait throws why it stopped: the change ends
   * promptly, and nothing it set off lands after it is put back.
   * @param {{signal?: AbortSignal|null}} [how]
   * @returns {Promise<void>}
   */
  async whenSettled({ signal = null } = {}) {
    await Promise.resolve();
    const stop = onAbort(signal, () => this._stopInteractiveWork());
    try {
      // Each task once: a destroyed analysis keeps a failed task for its owner.
      const awaited = new Set();
      for (;;) {
        const pending = [...(this._interactiveTasks ?? [])].filter(task => !awaited.has(task));
        if (pending.length === 0) break;
        for (const task of pending) awaited.add(task);
        await Promise.allSettled(pending);
      }
    } finally {
      stop();
    }
    throwIfAborted(signal);
  }

  /**
   * Stop the work this analysis has under way, as a newer input would: the
   * request is invalidated (its job canceled: its reads and worker tasks
   * end, nothing of it is published) and an update still waiting for its
   * delay never runs. What `whenSettled` does when the change waiting on it
   * is stopped; an analysis with work of its own besides the request
   * (Quick insights' job) stops that too.
   * @protected
   */
  _stopInteractiveWork() {
    this._invalidateAnalysisRequest();
    this._pendingUpdate.cancel();
    this._settleScheduledUpdate?.();
    this._settleScheduledUpdate = null;
  }

  /**
   * Update the page selector's cell counts in place. A UI without a page
   * selector component has no counts to update.
   */
  _updatePageSelectorCounts() {
    this._pageSelector?.updateCounts();
  }

  // ===========================================================================
  // Common Helper Methods
  // ===========================================================================

  /**
   * Check if analysis can run (common validation)
   * @returns {boolean}
   */
  _canRunAnalysis() {
    return (
      this._currentConfig.dataSource.variable &&
      this._selectedPages.length > 0 &&
      this._currentConfig.plotType
    );
  }

  /**
   * The update waiting for its delay (`_scheduleUpdate`): the one debounce,
   * made when first asked for (an analysis is also made without its
   * constructor, from its prototype).
   * @protected
   */
  get _pendingUpdate() {
    this._pendingUpdateDebounce ??= debounce(/** @param {number} requestId @param {() => void} settle */ (requestId, settle) => {
      if (this._settleScheduledUpdate === settle) this._settleScheduledUpdate = null;
      if (!this._isCurrentAnalysisIntent(requestId)) {
        settle();
        return;
      }
      const update = this._trackInteractiveTask(
        this._runAnalysisIfValid(requestId),
        'Scheduled analysis update'
      );
      update.then(settle, settle);
    }, (_requestId, _settle, delay) => delay);
    return this._pendingUpdateDebounce;
  }

  /**
   * Schedule an update once the choices settle (`_pendingUpdate`).
   * @param {number} delay - Debounce delay in ms (default 300)
   */
  _scheduleUpdate(delay = 300) {
    if (this._isDestroyed) return;
    const requestId = this._beginAnalysisIntent();
    // The update waiting for its delay is this analysis's work already, so
    // `whenSettled` (a step, an agent's action) waits for it, not only for
    // the update once it starts: what it changes belongs to the change that
    // scheduled it. A newer schedule replaces it (one pending at a time).
    this._settleScheduledUpdate?.();
    const { promise: scheduled, resolve: settle } = promiseWithResolvers();
    this._settleScheduledUpdate = settle;
    this._trackInteractiveTask(scheduled, 'Scheduled analysis update');
    this._pendingUpdate(requestId, settle, delay);
  }

  /**
   * Observe user-triggered asynchronous work without replacing the exact task
   * returned to direct callers. Destruction drains every still-active task.
   * @param {Promise<*>} task
   * @param {string} context
   * @returns {Promise<*>}
   * @protected
   */
  _trackInteractiveTask(task, context) {
    if (task === null || task === undefined || typeof task.then !== 'function') {
      throw new TypeError(`${context} must return a Promise`);
    }
    this._interactiveTasks ??= new Set();
    this._interactiveTasks.add(task);
    const releaseTask = () => {
      this._interactiveTasks.delete(task);
    };
    const observer = task.then(
      releaseTask,
      error => {
        // Once destruction starts, the lifecycle owner must retain the rejected
        // task until destroy() snapshots and settles it. Releasing here would
        // lose an already-queued same-turn rejection.
        if (this._isDestroyed) return;
        releaseTask();
        try {
          this._notifications.error(
            `${context} failed: ${sayFailure(error)}`,
            { ...failureDetails(error), category: 'analysis', title: 'Analysis error' }
          );
        } catch (reportingError) {
          this._interactiveFailures ??= [];
          this._interactiveFailures.push(
            combineLifecycleErrors(
              [error, reportingError],
              `${context} and failure reporting failed`
            )
          );
        }
      }
    );
    void Promise.resolve(observer).catch(() => {});
    return task;
  }

  /**
   * Publish a new input intent immediately, before any debounce delay.
   * @returns {number}
   * @protected
   */
  _beginAnalysisIntent() {
    const invalidationOwner = this._analysisInvalidationOwner;
    const requestId = this._analysisRequestTracker.next();
    this._activeAnalysisRequestId = null;
    this._analysisInvalidationOwner = null;
    this._isLoading = false;

    if (invalidationOwner !== null) {
      const cleanupErrors = [];
      for (const cleanup of invalidationOwner.cleanups) {
        try {
          cleanup();
        } catch (error) {
          cleanupErrors.push(error);
        }
      }
      if (cleanupErrors.length === 1) throw cleanupErrors[0];
      if (cleanupErrors.length > 1) {
        throw new AggregateError(
          cleanupErrors,
          'Analysis request invalidation cleanup failed'
        );
      }
    }
    return requestId;
  }

  /**
   * Start computation for either a scheduled intent or a direct invocation.
   * @param {number|null} requestId
   * @returns {number|null}
   * @protected
   */
  _startAnalysisRequest(requestId = null) {
    const ownedRequestId = requestId === null
      ? this._beginAnalysisIntent()
      : requestId;
    if (!this._isCurrentAnalysisIntent(ownedRequestId)) return null;
    this._activeAnalysisRequestId = ownedRequestId;
    this._analysisInvalidationOwner = {
      requestId: ownedRequestId,
      cleanups: new Set()
    };
    this._isLoading = true;
    return ownedRequestId;
  }

  /**
   * Register an exact-request cleanup that runs synchronously on invalidation.
   * Normal completion drops the cleanup without invoking it.
   * @param {number} requestId
   * @param {Function} cleanup
   * @returns {boolean} Whether the cleanup was registered to a live request
   * @protected
   */
  _registerAnalysisInvalidationCleanup(requestId, cleanup) {
    if (typeof cleanup !== 'function') {
      throw new TypeError(
        'Analysis invalidation cleanup must be a function'
      );
    }
    if (
      !this._isCurrentAnalysisRequest(requestId) ||
      this._analysisInvalidationOwner?.requestId !== requestId
    ) {
      cleanup();
      return false;
    }
    this._analysisInvalidationOwner.cleanups.add(cleanup);
    return true;
  }

  /**
   * Invalidate every scheduled or active request.
   * @returns {number} The new inert generation.
   * @protected
   */
  _invalidateAnalysisRequest() {
    return this._beginAnalysisIntent();
  }

  /**
   * @param {number} requestId
   * @returns {boolean}
   * @protected
   */
  _isCurrentAnalysisIntent(requestId) {
    return (
      !this._isDestroyed &&
      this._analysisRequestTracker.isCurrent(requestId)
    );
  }

  /**
   * @param {number} requestId
   * @returns {boolean}
   * @protected
   */
  _isCurrentAnalysisRequest(requestId) {
    return (
      this._activeAnalysisRequestId === requestId &&
      this._isCurrentAnalysisIntent(requestId)
    );
  }

  /**
   * Release loading ownership only when this exact request still owns it.
   * @param {number} requestId
   * @protected
   */
  _finishAnalysisRequest(requestId) {
    if (!this._isCurrentAnalysisRequest(requestId)) return;
    this._activeAnalysisRequestId = null;
    this._analysisInvalidationOwner = null;
    this._isLoading = false;
  }

  // ===========================================================================
  // Cancellable jobs
  // ===========================================================================

  /**
   * The view of this UI's running, canceled or failed job (Cancel, Run
   * again), created on first use; the UI places `root` where its result
   * appears.
   * @returns {ReturnType<typeof createJobStatusView>}
   * @protected
   */
  _getJobStatusView() {
    this._jobStatus ??= createJobStatusView({
      onRunAgain: () => this._runAgain()
    });
    return this._jobStatus;
  }

  /**
   * What to await before a draw that lands at any moment: drawing a result
   * builds its view and buttons again, which would take the click of a press
   * under way in the panel or its full view (`ui/core/press-hold.js`). Null
   * when no press is under way there, so a draw with nothing to wait for
   * stays synchronous.
   * @returns {Promise<void>|null}
   * @protected
   */
  _afterPress() {
    const scopes = [this._container, this._modal?._body].filter(scope => scope != null && pressUnderWay(scope));
    if (scopes.length === 0) return null;
    return (async () => {
      for (const scope of scopes) await pressEnded(scope);
    })();
  }

  /**
   * The one status line of the shown result (`components/result-line.js`),
   * created on first use and hidden until a result is shown; the UI places
   * `root` under its Run, above its result. It says the result in a few
   * words and holds the rest behind its (i): what the analysis says of its
   * result (`_showResultSummary`), whether it is out of date
   * (`_showResultStale`), the cells it used (`_showCellsUsed`) and how the
   * open cells were chosen (`_showCellChoice`).
   * @returns {ReturnType<typeof createResultLine>}
   * @protected
   */
  _getResultLine() {
    if (this._resultLine == null) {
      this._resultLine = createResultLine();
      this._renderResultLine();
    }
    return this._resultLine;
  }

  /**
   * What the analysis says of its shown result, on the result line: its
   * words of a known length (what was compared or drawn), the tone of the
   * most pressing thing it decided, the rows of the (i)'s table (a group
   * left out and why, in words a first-time user reads) and the buttons
   * that act on it (Recompute). Null when it says nothing of its own.
   * @param {import('./components/result-line.js').ResultSay|null} summary
   * @protected
   */
  _showResultSummary(summary) {
    this._resultSummary = summary;
    this._renderResultLine();
  }

  /**
   * Whether the shown result no longer matches what it was computed on, and
   * why: the result line then says so first.
   * @param {string|null} reason - A sentence, or null when it is current
   * @protected
   */
  _showResultStale(reason) {
    this._resultStale = reason;
    this._renderResultLine();
  }

  /**
   * Show how the cells a result was computed on were chosen: nothing when
   * every cell is open and every open cell's genes were read (or no result
   * is shown, `identity` null); else the subsample's method and share (a
   * warning when they are not a random sample of the file) and the gene
   * sample the result read genes for, with the way to read genes for more.
   * @param {import('../../../data/cell-identity.js').CellIdentity|null} identity
   * @param {{cells: number, of: number, groups?: Array}|null} [genes] - The
   *   gene sample the result read genes for (`shared/gene-sample-cells.js`),
   *   null when it read every open cell's or none
   * @protected
   */
  _showCellChoice(identity, genes = null) {
    // The cells used say the first pass on the gene sample (`describeCellsUsed`).
    this._cellsUsedGenes = genes;
    this._cellChoice = describeOpenCellChoice(identity, { genes: identity === null ? null : genes });
    this._renderResultLine();
  }

  /**
   * Say which cells the shown result used: a first pass's sample (refining,
   * or stopped before every cell), or every cell; nothing when no result is
   * shown (`shared/progressive-cells.js`). When the result read genes for a
   * sample of the open cells (the gene sample `_showCellChoice` was given),
   * it used each group's cells among that sample, never "every cell".
   * @param {{m: number, n: number}|null} sample
   * @param {number} [openCells]
   * @param {'refining'|'stopped'|null} [state]
   * @param {boolean} [shown] - A result on every open cell is shown
   * @protected
   */
  _showCellsUsed(sample, openCells = 0, state = null, shown = false) {
    this._cellsUsed = { sample, openCells, state, shown };
    this._renderResultLine();
  }

  /**
   * Draw the result line from what was said of the shown result, whichever
   * was said last. Its words are the first of: out of date; a first pass
   * under way or stopped; what the analysis says of its result; the cells it
   * used; how the open cells were chosen. Its tone is the most pressing of
   * them all, and its (i) holds each. The line carries its state as
   * attributes beside its words: the cells it used (`data-cells-used`), how
   * the open cells were chosen (`data-cell-choice`) and whether the result
   * is out of date (`data-stale`, "true" or "false").
   * @private
   */
  _renderResultLine() {
    const line = this._resultLine;
    if (line == null) return;
    const used = this._cellsUsed ?? null;
    const shown = used !== null && (used.sample !== null || used.shown);
    const cells = shown ? describeCellsUsed(used.sample, used.openCells, used.state, this._cellsUsedGenes ?? null) : null;
    const choice = this._cellChoice ?? null;
    const summary = this._resultSummary ?? null;
    const stale = this._resultStale ?? null;
    const words = [
      stale === null ? null : 'Out of date',
      used?.state === null || used?.state === undefined ? null : cells?.text ?? null,
      summary?.text ?? null,
      cells?.text ?? null,
      choice?.text ?? null,
      choice?.genes?.text ?? null,
    ].find(text => text !== null && text !== undefined) ?? null;
    line.line.dataset.cellsUsed = !shown ? '' : used.sample !== null ? 'sample' : this._cellsUsedGenes == null ? 'all' : 'genes';
    line.line.dataset.cellChoice = choice?.method ?? '';
    line.line.dataset.stale = String(stale !== null);
    if (words === null) {
      line.set(null);
      return;
    }
    const facts = [];
    if (stale !== null) facts.push({ label: 'Out of date', value: `${stale} Run it again to bring it up to date.` });
    facts.push(...(summary?.facts ?? []));
    if (cells !== null) facts.push({ label: 'Cells', value: cells.detail });
    if (choice?.title !== null && choice?.title !== undefined) facts.push({ label: 'Open cells', value: choice.title });
    if (choice?.genes !== null && choice?.genes !== undefined) facts.push({ label: 'Genes read for', value: choice.genes.detail });
    const actions = [...(summary?.actions ?? [])];
    if (choice?.genes !== null && choice?.genes !== undefined) {
      actions.push({ label: 'Read genes for more cells', onClick: () => { revealGeneReadControl(document); } });
    }
    line.set({
      text: words,
      tone: mostPressingTone([
        stale === null ? null : 'warning',
        used?.state === 'stopped' ? 'warning' : null,
        summary?.tone,
        choice?.tone,
        choice?.genes === null || choice?.genes === undefined ? null : 'warning',
      ]),
      facts,
      actions,
    });
  }

  /**
   * Run the analysis again after it was canceled or failed (Run again).
   * @protected
   */
  _runAgain() {
    if (this._isDestroyed) return;
    this._trackInteractiveTask(this._runAnalysisIfValid(), 'Analysis');
  }

  /**
   * Run request `requestId`'s computation as a cancellable job
   * (`app/jobs/cancellable-job.js`): its signal goes to every read and worker
   * task; Cancel (in the status view or the job's notification), a new
   * request, closing the window or switching the dataset cancel it.
   * Canceling invalidates the request, so nothing of it is published.
   *
   * @param {number} requestId
   * @param {{title: string, plan?: string|null}} options
   * @returns {CancellableJob}
   * @protected
   */
  _startAnalysisJob(requestId, { title, plan = null }) {
    const job = new CancellableJob({
      title,
      plan,
      readKind: 'analysis',
      notifications: this._notifications,
      onCancel: () => {
        if (this._isCurrentAnalysisRequest(requestId)) this._invalidateAnalysisRequest();
      }
    });
    this._registerAnalysisInvalidationCleanup(requestId, () => job.cancel());
    this._shownJob = job;
    // A UI without a document (a headless test) has no view to show.
    if (typeof document !== 'undefined') this._getJobStatusView().show(job);
    return job;
  }

  /**
   * End `job` by the outcome of its request: a failure is shown in the
   * status view and its notification (once), a cancellation is a calm
   * Canceled. Returns whether it failed.
   *
   * @param {CancellableJob} job
   * @param {unknown} error
   * @returns {boolean}
   * @protected
   */
  _failAnalysisJob(job, error) {
    if (isCancellation(error) || !job.running) {
      job.cancel();
      return false;
    }
    console.error(`[${this.constructor.name}] ${job.title} failed:`, error);
    job.fail(error);
    return true;
  }

  /**
   * Stop showing an ended job (the inputs changed): a running one stays.
   * @protected
   */
  _clearJobStatus() {
    if (this._shownJob?.running) return;
    this._shownJob = null;
    this._jobStatus?.show(null);
  }

  /**
   * Run analysis if configuration is valid (override for custom logic)
   */
  async _runAnalysisIfValid(scheduledRequestId = null) {
    if (this._isDestroyed) return;
    if (
      scheduledRequestId !== null &&
      !this._isCurrentAnalysisIntent(scheduledRequestId)
    ) {
      return;
    }
    if (!this._canRunAnalysis()) {
      const invalidationRequestId = this._invalidateAnalysisRequest();
      this._clearJobStatus();
      await this._hidePreview(invalidationRequestId);
      return;
    }
    // Where it cannot draw (its row closed, its window folded, the sidebar
    // hidden) no job starts: a plot's job waits for a place to draw in, and
    // a change of the open cells waits for every job
    // (`data/open-cells-work.js`). It runs when it is shown: a row of the
    // panel is handed its pages then (`AnalysisUIManager.switchToMode`), a
    // folded window or a closed section through the visibility gate.
    if (!this.isShown()) {
      if (this._highlightGate !== null && this._container != null && !isPanelShown(this._container)) this._highlightGate.request();
      return;
    }

    // A run reading genes while genes are read for more cells in the
    // background (the first gene's top-up): that stops and settles first, so
    // the run reads on the sample that stays.
    const holding = this._runReadsGenes() ? this.dataLayer?.holdGeneSample?.() ?? null : null;
    if (holding !== null) {
      await holding;
      if (this._isDestroyed) return;
    }
    const requestId = this._startAnalysisRequest(scheduledRequestId);
    if (requestId === null) return;
    const job = this._startAnalysisJob(requestId, { title: this._getJobTitle() });
    try {
      await this._runAnalysis(requestId, job);
      if (this._isCurrentAnalysisRequest(requestId)) job.succeed();
      else job.cancel();
    } catch (err) {
      if (!this._isCurrentAnalysisRequest(requestId) || isCancellation(err)) {
        job.cancel();
        return;
      }
      // The job's status view and notification say why; what the previous
      // run showed no longer answers the inputs.
      this._failAnalysisJob(job, err);
      await this._hidePreview(requestId);
    } finally {
      this._finishAnalysisRequest(requestId);
    }
  }

  /**
   * What this UI's job is called (its mode's name).
   * @returns {string}
   * @protected
   */
  _getJobTitle() {
    return 'Analysis';
  }

  /**
   * Whether the run about to start reads genes (override in subclass): it
   * then holds the gene sample still first (`DataLayer.holdGeneSample`).
   * @returns {boolean}
   * @protected
   */
  _runReadsGenes() {
    return false;
  }

  /**
   * Run the analysis (override in subclass): `job` is the request's
   * cancellable job, whose signal its reads and tasks take.
   *
   * @param {number} requestId - The request's generation
   * @param {import('../../jobs/cancellable-job.js').CancellableJob} job
   */
  async _runAnalysis(requestId, job) {
    throw new Error('_runAnalysis() must be implemented by subclass');
  }

  // ===========================================================================
  // Preview & Error Display
  // ===========================================================================

  /**
   * Hide the preview area
   *
   * @param {number|null} [requestId] - The request that hides it, for a subclass whose hiding waits
   */
  _hidePreview(requestId) {
    if (this._previewContainer) {
      // Purge any existing plot to prevent WebGL memory leaks
      const plotEl = this._previewContainer.querySelector('.analysis-preview-plot');
      if (plotEl) purgePlot(plotEl);
      this._previewContainer.innerHTML = '';
      this._previewContainer.classList.add('empty');
      this._previewContainer.classList.remove('loading');
    }
    if (this._actionsContainer) {
      this._actionsContainer.hidden = true;
    }
  }

  // ===========================================================================
  // Busy Signal
  // ===========================================================================

  /**
   * Claim that `region` is pending replacement until the returned release
   * function is called.
   *
   * Analysis content fills in after debounces, Plotly loading, data fetches
   * and asynchronous renders, so a region can change well after it appears.
   * `aria-busy` tells assistive technology -- and anything waiting for the
   * region to settle -- that it is still changing. Claims are counted, so a
   * superseded render that unwinds late cannot clear the busy state a newer
   * render still owns. Releasing twice is a no-op.
   *
   * @param {Element|null} [region]
   * @returns {() => void}
   * @protected
   */
  _claimBusy(region = this._container) {
    if (region === null || region === undefined) return () => {};
    if (
      typeof region.setAttribute !== 'function' ||
      typeof region.removeAttribute !== 'function'
    ) {
      throw new TypeError('Analysis busy region must be an element');
    }
    busyClaimCounts.set(region, (busyClaimCounts.get(region) ?? 0) + 1);
    publishBusyClaims(region);
    let released = false;
    return () => {
      if (released) return;
      released = true;
      const remaining = (busyClaimCounts.get(region) ?? 1) - 1;
      if (remaining > 0) busyClaimCounts.set(region, remaining);
      else busyClaimCounts.delete(region);
      publishBusyClaims(region);
    };
  }

  /**
   * Hold one busy claim on `region` for exactly the duration of `run`.
   *
   * @template T
   * @param {Element|null} region
   * @param {() => Promise<T>|T} run
   * @returns {Promise<T>}
   * @protected
   */
  async _whileBusy(region, run) {
    const release = this._claimBusy(region);
    try {
      return await run();
    } finally {
      release();
    }
  }

  /**
   * Level-triggered form of `_claimBusy()` for owners whose loading and
   * settled states are separate calls: at most one claim per region is held
   * on this UI's behalf, taken by `_setBusy(true)` and released by
   * `_setBusy(false)`.
   *
   * @param {boolean} busy
   * @param {Element|null} [region]
   * @protected
   */
  _setBusy(busy, region = this._container) {
    if (region === null || region === undefined) return;
    this._busyReleases ??= new Map();
    const release = this._busyReleases.get(region);
    if (busy) {
      if (release === undefined) {
        this._busyReleases.set(region, this._claimBusy(region));
      }
      return;
    }
    if (release !== undefined) {
      this._busyReleases.delete(region);
      release();
    }
  }

  // ===========================================================================
  // Cleanup & Lifecycle
  // ===========================================================================

  /**
   * Cleanup previous analysis data
   */
  _cleanupPreviousAnalysis() {
    if (this._previewContainer) {
      const plotEl = this._previewContainer.querySelector('.analysis-preview-plot');
      if (plotEl) purgePlot(plotEl);
    }

    if (this._modal?._plotContainer) {
      purgePlot(this._modal._plotContainer);
    }

    this._currentPageData = null;
  }

  /**
   * Destroy and cleanup the component
   */

  /**
   * Publish what this analysis's shown result holds besides its plot -- gene
   * sets, per-cell scores -- to the dataset's derived results
   * (`registries/derived-results.js`), or clear them (`result` null). The
   * analyses whose results a notebook pulls back override it.
   *
   * @param {Object|null} _result
   * @protected
   */
  _publishDerivedResults(_result) {}

  /** `_publishDerivedResults`, reported instead of thrown: it never stops an analysis. */
  _publishDerivedResultsSafely(result) {
    try {
      this._publishDerivedResults(result);
    } catch (error) {
      console.error(`[${this.constructor.name}] Publishing derived results failed:`, error);
    }
  }
  destroy() {
    if (this._baseDestroyPromise != null) {
      return this._baseDestroyPromise;
    }

    const { promise: destroyTask, resolve: resolveDestroy, reject: rejectDestroy } = promiseWithResolvers();
    this._baseDestroyPromise = destroyTask;

    const errors = [];
    this._isDestroyed = true;
    this._highlightGate?.destroy();
    this._highlightGate = null;
    try {
      this._invalidateAnalysisRequest();
    } catch (error) {
      errors.push(error);
    }
    this._jobStatus?.destroy();
    this._jobStatus = null;
    this._shownJob = null;
    this._pendingUpdate.cancel();
    // The update that will not run now is settled, so nothing waits for it.
    this._settleScheduledUpdate?.();
    this._settleScheduledUpdate = null;

    void Promise.resolve().then(async () => {
      const interactiveOutcomes = await Promise.allSettled([
        ...(this._interactiveTasks ?? [])
      ]);
      errors.push(
        ...interactiveOutcomes
          .filter(outcome => outcome.status === 'rejected')
          .map(outcome => outcome.reason)
      );
      errors.push(...(this._interactiveFailures ?? []));
      this._interactiveTasks?.clear();
      this._interactiveFailures = [];
      try {
        await this._cleanupPreviousAnalysis();
      } catch (error) {
        errors.push(error);
      }

      const modal = this._modal;
      if (modal) {
        try {
          await closeModal(modal);
        } catch (error) {
          errors.push(error);
        }
        if (this._modal === modal) this._modal = null;
      }

      if (this._container) {
        try {
          this._container.innerHTML = '';
        } catch (error) {
          errors.push(error);
        }
      }

      this._selectedPages = [];
      this._lastResult = null;
      this._publishDerivedResultsSafely(null);
      this._currentPageData = null;
      this._isLoading = false;

      const failure = combineLifecycleErrors(
        errors,
        'Analysis UI destruction failed'
      );
      if (failure) throw failure;
    }).then(resolveDestroy, rejectDestroy);
    void destroyTask.catch(() => {});
    return destroyTask;
  }
}

/**
 * BaseAnalysisUI - Abstract Base Class for Analysis UI Components
 *
 * Provides common functionality shared by all analysis UI modes:
 * - Container initialization
 * - Notification integration
 * - Page change handling
 * - Modal management
 * - Export functionality (PNG, SVG, PDF, CSV)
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
import { defaultPageIds, expandPagesWithDerived } from '../shared/page-derivation-utils.js';
import { isRunRefusal } from '../shared/run-refusals.js';
import { closeModal } from './components/modal.js';
import { createControlScope } from './components/control-accessibility.js';
import { purgePlot } from '../plots/plotly-loader.js';
import { labelNow, namesShown, renames } from '../options/followed-names.js';
import { CancellableJob, createRequestIdTracker } from '../../jobs/cancellable-job.js';
import { isCancellation, onAbort, throwIfAborted } from '../../../utils/abort.js';
import { createJobWatch } from '../../jobs/job-watch.js';
import { createStatusLine } from '../../ui/components/controls.js';
import { runLineWords } from '../../ui/components/run-line.js';
import { createResultLine, mostPressingTone } from './components/result-line.js';
import { describeCellsUsed } from '../shared/progressive-cells.js';
import { CELLS_APART_SHORT, againWords } from '../shared/cells-taken.js';
import { describeOpenCellChoice, openCellFacts } from '../shared/open-cell-choice.js';
import { revealGeneReadControl } from '../../ui/modules/gene-read-control.js';
import { sameValue } from '../../state/domains/same-value.js';
import { isPlainRecord, requireExactKeys } from '../../../utils/exact-record.js';
import { ContractError, combineErrors, failureDetails, joinFailure, sayFailure } from '../../../utils/errors.js';
import { noDatasetOpenTo } from '../../../words/no-dataset.js';
import { debounce } from '../../../utils/debounce.js';
import { formatCountOf } from '../../../utils/format-units.js';
import { promiseWithResolvers } from '../../../utils/promise-resolvers.js';
import { upperFirst } from '../../../utils/text-case.js';
import { PARTS_WERE_MISSING } from '../../compute/describe.js';
import { listNames, plainSentence, quoteName } from '../../actions/targets/names.js';
import { chooseAsText } from '../../utils/other-modality.js';

/** What a result says of values it was computed from that were missing where the dataset is read from. */
export const PARTS_MISSING_FACT = Object.freeze({ label: 'Parts missing', value: PARTS_WERE_MISSING, tone: /** @type {'warning'} */ ('warning') });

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
 * @param {'page-data'|'group-data'|'split-data'|'signature-scores'} layout
 * @param {Array<{pageName: string, series?: string, values: ArrayLike<unknown>, cellIndices?: ArrayLike<number>, categories?: string[], missingCode?: number}>} pageData
 * @param {string} column - 'page-data', 'group-data', 'split-data': the value column's name; 'signature-scores': `page` or `group` (`perCellCSVHeader`)
 * @param {import('../../../data/cell-identity.js').CellIdentity} identity - The open dataset's cells
 * @returns {Promise<Blob>}
 */
export async function writePerCellCSV(layout, pageData, column, identity) {
  const header = perCellCSVHeader(layout, column);
  const pages = pageData.map(pd => {
    const { values, cellIndices } = pageInOriginalOrder(pd, identity);
    return {
      pageName: pd.pageName,
      series: pd.series ?? null,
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

/**
 * The analysis each container was last drawn by. One let go empties its
 * container some time after (`destroy`), when another may stand there already
 * (`AnalysisUIManager.resetMode`): it empties only its own.
 * @type {WeakMap<HTMLElement, BaseAnalysisUI>}
 */
const drawnIn = new WeakMap();

function requirePageIds(pageIds, label) {
  if (!Array.isArray(pageIds)) {
    throw new ContractError('analysis-pages-list', `${label} must be an array`);
  }
  const seen = new Set();
  for (const pageId of pageIds) {
    if (typeof pageId !== 'string' || pageId.length === 0) {
      throw new ContractError('analysis-page-id', `${label} must contain non-empty string page IDs`);
    }
    if (seen.has(pageId)) {
      throw new ContractError('analysis-page-id-twice', `${label} contains duplicate page ID "${pageId}"`);
    }
    seen.add(pageId);
  }
}

function requireAnalysisConfig(config) {
  requireExactKeys(
    config,
    ['dataSource', 'plotOptions', 'plotType'],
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
    throw new ContractError('analysis-config-source-type', 'Analysis config dataSource.type is unsupported');
  }
  if (typeof config.dataSource.variable !== 'string') {
    throw new ContractError('analysis-config-variable', 'Analysis config dataSource.variable must be a string');
  }
  if (
    (config.dataSource.type.length === 0) !==
    (config.dataSource.variable.length === 0)
  ) {
    throw new ContractError('analysis-config-source-incomplete',
      'Analysis config dataSource type and variable must both be empty or both be selected'
    );
  }
  if (typeof config.plotType !== 'string') {
    throw new ContractError('analysis-config-plot-type', 'Analysis config plotType must be a string');
  }
  if (!isPlainRecord(config.plotOptions)) {
    throw new ContractError('analysis-config-plot-options', 'Analysis config plotOptions must be an object');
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

/**
 * Abstract base class for all analysis UI components
 */
export class BaseAnalysisUI {
  /**
   * @param {Object} options
   * @param {Object} options.comparisonModule - Reference to main comparison module
   * @param {Object} options.dataLayer - Enhanced data layer
   * @param {() => string[]|null} [options.sharedPages] - The pages the panel's analyses share
   *   (`AnalysisUIManager.sharedPages`); a window's analysis shares none
   */
  constructor(options) {
    this.comparisonModule = options.comparisonModule;
    this.dataLayer = options.dataLayer;
    this._sharedPages = options.sharedPages ?? null;
    this._instanceId = options.instanceId || '';
    /** What the page called the fields, the genes and the categories when the settings were last held to it (`_renamedSince`). */
    this._pageNames = namesShown(this.dataLayer?.state ?? null);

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

    /**
     * The highlight pages chosen in it (a person's click, an action, a
     * restored value; an empty list: none of them), null until some are:
     * `getSelectedPages` says which it compares then. The one record of
     * them, and all its settings hold of the pages.
     * @type {string[]|null}
     */
    this._chosenPages = null;
    // The settings it opened with (`markOpened`), null for an analysis that is no row of the panel and where they are not known.
    this._openedWith = null;

    // What it plots and how.
    this._currentConfig = {
      dataSource: {
        type: '',
        variable: ''
      },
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
    /** @type {ReturnType<typeof createJobWatch>|null} */
    this._jobWatch = null;
    /** @type {CancellableJob|null} The job the panel says of */
    this._shownJob = null;
    /** What the result line says of a run of a panel that has no Run. @type {import('../../jobs/job-watch.js').RunningSaid|import('../../jobs/job-watch.js').EndedSaid|null} */
    this._runOnLine = null;
    // What the result line says (`_renderResultLine`): the cells the shown
    // result used, the gene sample it read genes for and how the open cells
    // were chosen, what the analysis says of it, and whether it is stale.
    this._resultLine = null;
    /** The same line under the title of the expanded view, while that is open. @type {{modal: any, line: ReturnType<typeof createResultLine>}|null} */
    this._expandedLine = null;
    this._cellsUsed = null;
    this._cellsUsedGenes = null;
    this._cellsOf = null;
    this._cellsApart = null;
    this._partsMissing = false;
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
   * again on them. A setting follows what the person renames
   * (`_renamedSince`). None rewrites one that names a field the dataset no
   * longer holds: it is kept, said as such (`_goneText`), and the person's
   * to change.
   */
  onFieldsChanged() {}

  /** A field's colors changed (`colors:changed`): what is drawn in them follows. */
  onColorsChanged() {}

  /**
   * The person renamed a field, a category or a highlight page: what holds
   * its name is called so too, in the step that renames
   * (`FormBasedAnalysisUI.followRenames`; Detailed has its own). Quick reads
   * the names of now each time it draws.
   */
  followRenames() {}

  /**
   * Hear the computed data's changes once a result is held, which may have
   * read some of it (one removed or made again with other values makes the
   * result stale), or an option names clusters of it. @protected
   */
  _watchComputed() {
    if (this._stopComputedWatch !== null) return;
    const link = this.comparisonModule?.computedResults?.() ?? null;
    if (link === null) return;
    this._stopComputedWatch = link.subscribe(() => {
      if (!this._isDestroyed) this._onComputedChanged(link);
    });
  }

  /**
   * The computed data changed (`link`, `ComparisonModule.computedResults`).
   * @param {{value: Function, statusOf: Function}} _link
   * @protected
   */
  _onComputedChanged(_link) {}

  /**
   * What was renamed since the settings were last held to the page's names
   * (`options/followed-names.js`), or null; asked once a change, by what
   * then puts the new names in its settings.
   * @protected
   */
  _renamedSince() {
    const before = this._pageNames;
    this._pageNames = namesShown(this.dataLayer?.state ?? null);
    return renames(before, this._pageNames);
  }

  /**
   * What the page calls the category of `field` that is `label` in the file
   * (`options/followed-names.js` `labelNow`).
   * @param {string} field - As the page calls it
   * @param {string} label
   * @param {string|undefined} of - The digest of the field's numbered groups; undefined for groups with names
   * @protected
   */
  _categoryNow(field, label, of) {
    return labelNow(this._pageNames, this._pageNames.lasting.obs.get(field) ?? field, label, of);
  }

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
    return type === 'gene_expression' ? this.dataLayer.holdsGene(key) : this.dataLayer.getVariableInfo(type, key) !== null;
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
   * `_goneText` of a gene: one that is a feature of another modality since
   * the data mapping changed is said with the name to choose it by.
   * @param {string} gene
   * @returns {string}
   * @protected
   */
  _goneGeneText(gene) {
    const feature = this.dataLayer.state?.featuresAmong?.([gene])[0];
    return feature === undefined ? this._goneText([gene]) : plainSentence(chooseAsText(feature));
  }

  /**
   * The same in the few words a status line has room for at any width of
   * the sidebar: `Group by: not in this dataset` after the control that
   * names it, `Genes: a deleted gene` when it names a gene the person
   * deleted, `2 fields not in this dataset` after a count. The name itself
   * is in the control, which shows the value held, and in the sentence
   * behind the line (`_goneText`, `_deletedGeneText`, its tooltip).
   * @param {{control: string, deleted?: boolean}|{count: number}} what - The label of the one control that names it (and whether it names a deleted gene), or how many chosen fields do
   * @returns {string}
   * @protected
   */
  _goneWords(what) {
    if (!('control' in what)) return `${formatCountOf(what.count, 'field')} not in this dataset`;
    return `${what.control}: ${what.deleted === true ? 'a deleted gene' : 'not in this dataset'}`;
  }

  /**
   * The one sentence that says a setting names a gene the person deleted,
   * which they can restore: `"CD3E" was deleted; restore it from Deleted
   * fields, or choose another gene.`
   * @param {string} gene
   * @returns {string}
   * @protected
   */
  _deletedGeneText(gene) {
    return `${plainSentence(quoteName(gene))} was deleted; restore it from Deleted fields, or choose another gene.`;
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
    throw Object.assign(new Error('_render() must be implemented by subclass'), { code: 'analysis-ui-render-missing' });
  }

  /**
   * Render the control panel
   * @abstract
   */
  _renderControls() {
    throw Object.assign(new Error('_renderControls() must be implemented by subclass'), { code: 'analysis-ui-controls-missing' });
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
    this._standIn(container);
    this._highlightGate?.destroy();
    this._highlightGate = createVisibilityGatedRender(
      container,
      () => this._applyHighlightChange()
    );
    this._render();
  }

  /**
   * Set configuration
   * @param {Object} config
   */
  setConfig(config) {
    requireAnalysisConfig(config);
    this._currentConfig = cloneSettings(config);
    this._renderControls();
    this._scheduleUpdate();
  }

  /** The analysis is drawn in `container` from now on. @protected */
  _standIn(container) {
    this._container = container;
    drawnIn.set(container, this);
  }

  /**
   * The settings as they are held, not copied and not checked: what
   * `exportSettings` writes a copy of, and what `isAsOpened` compares.
   * @returns {{ selectedPages?: string[]|null, config: Object }}
   * @protected
   */
  _heldSettings() {
    return { ...this._heldPages(), config: this._currentConfig };
  }

  /**
   * What its settings hold of the highlight pages: those chosen in it, null
   * for none chosen; nothing for an analysis that compares none
   * (`offersPages`). So no change of the highlights is one of its settings,
   * but that of a page it was given.
   * @returns {{selectedPages?: string[]|null}}
   * @protected
   */
  _heldPages() {
    return this.offersPages() ? { selectedPages: this._chosenPages } : {};
  }

  /**
   * Take `settings`, those it holds now when not given, as those it opened
   * with; null where they are not known, and it is then not as it opened.
   * @param {Object|null} [settings]
   */
  markOpened(settings = this._heldSettings()) {
    this._openedWith = structuredClone(settings);
  }

  /** The settings it opened with (`markOpened`), or null. @returns {Object|null} */
  openedWith() {
    return this._openedWith;
  }

  /**
   * Whether its settings are those it opened with: nothing was chosen in it
   * since. What the data moved meanwhile (`followData`) is no choice.
   * @returns {boolean}
   */
  isAsOpened() {
    return this._openedWith !== null && sameValue(this._openedWith, this._heldSettings());
  }

  /**
   * Run `change`, by which the analysis follows the data or the panel (a page
   * made, a field gone, the pages chosen in another analysis): one that was
   * as it opened is so after it.
   * @param {() => void} change
   */
  followData(change) {
    const asOpened = this.isAsOpened();
    change();
    if (asOpened) this.markOpened();
  }

  /**
   * What of its options form is open (`options/form-folds.js`), or null:
   * nothing is, or it has no options form.
   * @returns {import('../options/form-folds.js').FormFolds|null}
   */
  getFolds() {
    return null;
  }

  /**
   * Open and fold its options form as `getFolds` gave it; nothing without one.
   * @param {import('../options/form-folds.js').FormFolds|null} _folds
   */
  setFolds(_folds) {}

  /**
   * Export a settings-only snapshot for cloning/copying.
   * Results (plots/data) are intentionally excluded.
   * @returns {{ selectedPages?: string[]|null, config: Object }}
   */
  exportSettings() {
    requireAnalysisConfig(this._currentConfig);
    return cloneSettings(this._heldSettings());
  }

  /**
   * The settings of a copy of it that stands by itself (a window's): the
   * pages it compares are the copy's own where they are those the panel's
   * analyses share, which a window does not follow.
   * @returns {Object}
   */
  exportSettingsApart() {
    const settings = this.exportSettings();
    if (settings.selectedPages === null) settings.selectedPages = this._sharedChoice();
    return settings;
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
   * @returns {{ selectedPages?: string[]|null, config: Object }}
   * @protected
   */
  _requireBaseSettings(settings) {
    if (!isPlainRecord(settings)) {
      throw new ContractError('analysis-settings-object', 'Analysis settings must be an object');
    }
    this._requireHeldPages(settings, 'Analysis settings selectedPages');
    requireAnalysisConfig(settings.config);

    return {
      ...(this.offersPages() ? { selectedPages: settings.selectedPages } : {}),
      config: cloneSettings(settings.config)
    };
  }

  /** The keys its settings hold the pages under (`_heldPages`). @returns {string[]} @protected */
  _heldPageKeys() {
    return this.offersPages() ? ['selectedPages'] : [];
  }

  /**
   * The pages settings hold (`_heldPages`), checked: none chosen, or pages
   * there are, each with cells.
   * @param {{selectedPages?: unknown}} settings
   * @param {string} label
   * @protected
   */
  _requireHeldPages({ selectedPages }, label) {
    if (this.offersPages() && selectedPages !== null) this._requireAvailableSelectedPages(selectedPages, label);
  }

  /**
   * Apply settings after a concrete subclass validates its complete schema.
   * @param {{ selectedPages?: string[]|null, config: Object }} settings
   * @protected
   */
  _applyBaseSettings(settings) {
    this._choosePages(settings.selectedPages ?? null);
    this.setConfig(cloneSettings(settings.config));
  }

  /**
   * Import a settings snapshot previously produced by exportSettings().
   * @param {{ selectedPages?: string[]|null, config: Object }} settings
   */
  importSettings(settings) {
    requireExactKeys(
      settings,
      ['config', ...this._heldPageKeys()],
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
      throw new ContractError('analysis-result-not-null',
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
    throw new ContractError('analysis-result-left-out',
      `${this.constructor.name} recomputes its result from its settings; ` +
      'a session cannot leave a result of it out'
    );
  }

  // ===========================================================================
  // Page/Highlight Change Handlers
  // ===========================================================================

  /**
   * Choose the pages it compares (an action's, a person's from another
   * analysis; an empty list: none of them), and draw it with them.
   * @param {string[]} pageIds - Page IDs
   */
  onPageSelectionChange(pageIds) {
    if (!this.offersPages()) throw new ContractError('analysis-pages-none', `${this.constructor.name} compares no highlight pages`);
    this._requireAvailableSelectedPages(pageIds, 'Analysis selectedPages');
    this._choosePages(pageIds);
    this.showPages();
  }

  /** @param {string[]|null} pageIds - As `_chosenPages` holds them @protected */
  _choosePages(pageIds) {
    this._chosenPages = pageIds === null ? null : [...pageIds];
  }

  /** The pages chosen in it, null while none are. @returns {string[]|null} */
  chosenPages() {
    return this._chosenPages === null ? null : [...this._chosenPages];
  }

  /** Whether pages are chosen in it (`analysis-modes.js` `pages`): its form offers the highlight pages to compare. @returns {boolean} */
  offersPages() {
    return false;
  }

  /** The highlight pages it compares as its settings are now; none where it compares none. @returns {string[]} */
  pagesCompared() {
    return this.getSelectedPages();
  }

  /** The pages offered to choose from: the highlight pages, and the rest of each. @returns {Array<{id: string, name: string}>} */
  pagesOffered() {
    return expandPagesWithDerived(this.dataLayer.getPages(), { includeRestOf: true });
  }

  /** The pages the panel's analyses share, null while none are, or it shares none. @returns {string[]|null} @protected */
  _sharedChoice() {
    return this._sharedPages?.() ?? null;
  }

  /** The pages it compares while none are chosen in it. @returns {string[]} @protected */
  _pagesByDefault() {
    return this._sharedChoice() ?? defaultPageIds(this.pagesOffered(), pageId => this.dataLayer.getCellCountForPageId(pageId));
  }

  /** Whether its form shows other pages than it compares. @returns {boolean} @protected */
  _showsOtherPages() {
    return this._pageSelector != null && !sameValue(this._pageSelector.getSelectedPages(), this.getSelectedPages());
  }

  /** A person chose pages in its form: a step of theirs (`analysis.pages.set`). @param {string[]} pageIds @protected */
  _takePersonsPages(pageIds) {
    this._choosePages(pageIds);
    this._recordPersonChange('pages', { pageIds: [...pageIds] });
  }

  /** Draw its form and what it shows again, of the pages there are and of those it compares. */
  showPages() {
    this._renderControls();
    this._scheduleUpdate();
  }

  /**
   * The highlight pages there are, the cells they hold or the pages the
   * panel shares are others. A chosen page that can be compared no more
   * (gone, or without a cell) is let go, whether it is read now or not, and
   * with the last of them the choice: so its settings, which a history step
   * and a session keep, never name such a page. While it is shown, its form
   * is drawn again where it now compares other pages than the form shows.
   * @param {{shown: boolean}} how - `shown`: it is the analysis on the screen; another is drawn when it is next shown
   */
  followPages({ shown }) {
    if (this._chosenPages !== null) {
      const there = new Set(this.pagesOffered().map(page => page.id));
      const kept = this._chosenPages.filter(id => there.has(id) && this.dataLayer.getCellCountForPageId(id) > 0);
      if (kept.length < this._chosenPages.length) this._choosePages(kept.length === 0 ? null : kept);
    }
    if (shown && this._showsOtherPages()) this.showPages();
  }

  /** The highlight pages are others, or one of them gained or lost its cells: an analysis with options offers them again. */
  onPagesOffered() {}

  /**
   * The pages it compares where it compares pages: those chosen in it, else
   * those the panel's analyses share, else every page with cells
   * (`defaultPageIds`). Worked out from what was chosen and the pages there
   * are, never kept: opening its row, a page made or a jump in the history
   * leaves nothing of them behind.
   * @returns {string[]}
   */
  getSelectedPages() {
    return this.offersPages() ? this.chosenPages() ?? this._pagesByDefault() : [];
  }

  /**
   * Require selected pages to be among those offered (`pagesOffered`) and to
   * contain cells.
   *
   * @param {string[]} pageIds
   * @param {string} label
   * @protected
   */
  _requireAvailableSelectedPages(pageIds, label) {
    requirePageIds(pageIds, label);
    const availablePageIds = new Set(this.pagesOffered().map(page => page.id));
    for (const pageId of pageIds) {
      if (!availablePageIds.has(pageId)) {
        throw Object.assign(new Error(`${label} page "${pageId}" was not found`), { code: 'analysis-page-missing' });
      }
      if (this.dataLayer.getCellCountForPageId(pageId) === 0) {
        throw Object.assign(new RangeError(
          `${label} page "${pageId}" has zero cells and cannot be selected`
        ), { code: 'analysis-page-empty' });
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

    if (this.getSelectedPages().length > 0 && this._currentConfig.dataSource.variable) {
      this._scheduleUpdate();
    }
  }

  /**
   * The categories its plot draws in the colors of their fields' legends, by
   * their names: what the picture of it says of them. None, of one that draws none.
   * @returns {Array<{field: string, names: string[]}>}
   */
  colorsDrawn() {
    return [];
  }

  /**
   * The name its plot's image files are written under, without extension
   * (its plot panel's, as its PNG, SVG and PDF buttons write them); null for
   * an analysis that draws no plot.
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

  /** Whether it shows a result, one it runs or one it draws as it is asked. */
  showsResult() {
    return this._lastResult !== null;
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
    job.cancel({ pressed: true });
    return true;
  }

  /**
   * A change the person made in this analysis (its pages, its options,
   * `kind`): the comparison module records it as the matching action's
   * step (`analysis/actions.js`). A change an action made is recorded by the
   * dispatcher instead, so the action paths never call this.
   *
   * @param {'pages'|'set'|'view'} kind - 'view': how it is shown (`analysis.view.set`)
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
   *
   * Work that failed (a redraw that threw) is said to the person by its
   * toast (`_trackInteractiveTask`), and the wait throws its first failure:
   * a change waiting on it is not told it drew what it did not.
   * @param {{signal?: AbortSignal|null}} [how]
   * @returns {Promise<void>}
   */
  async whenSettled({ signal = null } = {}) {
    // The work under way at the call, taken now: a task that fails before the
    // next microtask has left `_interactiveTasks` by then, and is heard still.
    const atCall = [...(this._interactiveTasks ?? [])];
    await Promise.resolve();
    const stop = onAbort(signal, () => this._stopInteractiveWork());
    let failure = null;
    try {
      // Each task once: a destroyed analysis keeps a failed task for its owner.
      const awaited = new Set();
      let pending = new Set(atCall);
      for (;;) {
        for (const task of this._interactiveTasks ?? []) if (!awaited.has(task)) pending.add(task);
        if (pending.size === 0) break;
        for (const task of pending) awaited.add(task);
        const settled = await Promise.allSettled(pending);
        failure ??= settled.find(outcome => outcome.status === 'rejected') ?? null;
        pending = new Set();
      }
    } finally {
      stop();
    }
    throwIfAborted(signal);
    if (failure !== null) throw failure.reason;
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
      this.getSelectedPages().length > 0 &&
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
   *
   * `sent`: the task ends with an action this analysis sent (a run that takes
   * other steps first, its plot to the figure page). That is the dispatcher's
   * work: it may wait for its turn behind a change that waits for this
   * analysis (`whenSettled`, `destroy`), so neither waits for it. Its failure
   * is said as any other's.
   * @param {Promise<*>} task
   * @param {string} context
   * @param {{sent?: boolean}} [how]
   * @returns {Promise<*>}
   * @protected
   */
  _trackInteractiveTask(task, context, { sent = false } = {}) {
    if (task === null || task === undefined || typeof task.then !== 'function') {
      throw new ContractError('analysis-promise', `${context} must return a Promise`);
    }
    this._interactiveTasks ??= new Set();
    if (!sent) this._interactiveTasks.add(task);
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
            combineErrors(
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
      throw new ContractError('analysis-invalidation-cleanup',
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

  /** What says the job of this panel (`jobs/job-watch.js`), made on first use. @protected */
  _watchOfJob() {
    this._jobWatch ??= createJobWatch(said => this._sayRun(said));
    return this._jobWatch;
  }

  /** Follow `job`: the panel says how it goes, and how it ended without a result. @param {CancellableJob} job @protected */
  _followJob(job) {
    this._shownJob = job;
    this._watchOfJob().follow(job);
  }

  /**
   * Say the panel's run, or how it ended without a result (null: nothing of
   * either): on the result line, with Cancel, where a panel draws by itself.
   * A form says it at its Run.
   * @param {import('../../jobs/job-watch.js').RunningSaid|import('../../jobs/job-watch.js').EndedSaid|null} said
   * @protected
   */
  _sayRun(said) {
    this._runOnLine = said;
    this._renderResultLine();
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
      this._resultLine = createResultLine(this._resultInfo());
      this._renderResultLine();
    }
    return this._resultLine;
  }

  /**
   * Say of the shown result in its expanded view what its line says in the
   * panel, for as long as the view is open; null: it closed. A result out of
   * date is dimmed there as it is in the panel.
   * @param {any} modal - `components/modal.js`
   * @protected
   */
  _sayInExpanded(modal) {
    this._expandedLine = modal === null ? null : { modal, line: createResultLine(this._resultInfo()) };
    if (this._expandedLine === null) return;
    modal._status.replaceChildren(this._expandedLine.line.root);
    this._renderResultLine();
  }

  /**
   * What the analysis says of its shown result, on the result line: its
   * words of a known length (what was compared or drawn), the rows of the
   * (i)'s table (a group left out and why, in words a first-time user
   * reads; the line takes the tone of the most pressing) and the buttons
   * that act on it (Recompute). Null when it says nothing of its own; without
   * words, the line has those of what else is said of the result.
   * @param {Partial<import('./components/result-line.js').ResultSay>|null} summary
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
    this._cellChoice = describeOpenCellChoice(identity, { genes: identity === null ? null : genes, names: namesShown(this.dataLayer?.state ?? null) });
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

  /** The run that refined the first pass on screen, if one did, goes no further: the first pass stays, said to be one. @protected */
  _stopRefining() {
    const { sample = null, openCells = 0, state = null } = this._cellsUsed ?? {};
    if (state === 'refining') this._showCellsUsed(sample, openCells, 'stopped');
  }

  /**
   * Say which of the open cells the shown result is of, where it is not
   * every one (`shared/cells-taken.js` `cellsOfResult`); null: every one, or
   * no result.
   * @param {{text: string, words: string}|null} of
   * @protected
   */
  _showCellsOf(of) {
    this._cellsOf = of;
    this._renderResultLine();
  }

  /**
   * Say that a run asked the same would take other cells now than the shown
   * result is of (`shared/cells-taken.js` `cellsApart`); null: the same, or
   * no result. It is no reason to dim the result: it stays what it was.
   * @param {(import('../shared/cells-taken.js').CellsApart & {again?: string})|null} apart - `again`: what makes one of those cells,
   *   where that is not a run of this analysis alone
   * @protected
   */
  _showOtherCells(apart) {
    if ((apart?.sentence ?? null) === (this._cellsApart?.sentence ?? null)) return;
    this._cellsApart = apart;
    this._renderResultLine();
  }

  /**
   * Say that parts of the values the shown result was computed from were
   * missing (`data/anndata/missing-parts.js`).
   * @param {boolean} missing
   * @protected
   */
  _showPartsMissing(missing) {
    if (missing === this._partsMissing) return;
    this._partsMissing = missing;
    this._renderResultLine();
  }

  /** The tip under the facts of the result line's (i): how a run's result is read. @protected */
  _resultInfo() {
    return { tip: 'analysis-result' };
  }

  /** What the shown result says by another name than its run did, a clause each. @protected @returns {string[]} */
  _renamedSaid() {
    return [];
  }

  /** What makes an out-of-date result anew, as a sentence about it begins: "Run it again to export it." */
  runAgainWords() {
    return 'Run it again';
  }

  /**
   * The press the line of a result of other cells than are shown has on it,
   * where the analysis has no Run to do it; null where it has.
   * @returns {import('./components/result-line.js').ResultAction|null}
   * @protected
   */
  _lineAction() {
    return null;
  }

  /**
   * That the shown result is of a first pass's cells, one that goes on or was
   * stopped before every cell; null for a result of all of them.
   * @returns {import('../shared/result-facts.js').ResultFact|null}
   * @protected
   */
  _firstPassFact() {
    const { sample = null, openCells = 0, state = null } = this._cellsUsed ?? {};
    if (sample === null) return null;
    return { label: 'So far', value: describeCellsUsed(sample, openCells, state, this._cellsUsedGenes ?? null).detail, tone: state === 'stopped' ? 'warning' : 'info' };
  }

  /**
   * Draw the result line from what was said of the shown result, whichever
   * was said last. Its words are the first of: the run of a panel without a
   * Run, or how it ended without a result, unless a first pass is on screen
   * which that run refines or was canceled at (what is on screen is said, the
   * run is behind the (i)); out of date; a first pass under way or stopped;
   * of other cells than are shown; what the analysis
   * says of its result; the cells it is of, or used; how the open cells were
   * chosen. Its tone is the most pressing of them all, and its (i) holds
   * each. The line carries its state as attributes beside its words: the
   * cells it used (`data-cells-used`: every open cell, `all`; those it is of,
   * `some`; a first pass's; those genes are read for), how the open cells
   * were chosen (`data-cell-choice`), whether the result is out of date
   * (`data-stale`, "true" or "false") and whether it is of other cells than
   * are shown (`data-other-cells`, likewise).
   * @private
   */
  _renderResultLine() {
    const expanded = this._expandedLine ?? null;
    const lines = [this._resultLine ?? null, expanded?.line ?? null].filter(line => line !== null);
    if (lines.length === 0) return;
    const used = this._cellsUsed ?? null;
    const shown = used !== null && (used.sample !== null || used.shown);
    const cells = shown ? describeCellsUsed(used.sample, used.openCells, used.state, this._cellsUsedGenes ?? null) : null;
    const of = this._cellsOf ?? null;
    const choice = this._cellChoice ?? null;
    const summary = this._resultSummary ?? null;
    const stale = this._resultStale ?? null;
    const apart = this._cellsApart ?? null;
    const renamed = this._renamedSaid();
    const press = this._lineAction();
    const run = this._runOnLine ?? null;
    const ofFirstPass = (run?.state === 'running' && used?.state === 'refining') || (run?.state === 'cancelled' && used?.state === 'stopped');
    const words = [
      run === null || ofFirstPass ? null : run.state === 'running' ? runLineWords(run.parts) : run.words,
      stale === null ? null : 'Out of date',
      used?.state === null || used?.state === undefined ? null : cells?.text ?? null,
      this._partsMissing ? 'Computed with parts missing' : null,
      // The line, its (i) and its button stand on one row of the narrowest sidebar.
      apart === null ? null : upperFirst(press === null ? apart.text : CELLS_APART_SHORT),
      summary?.text ?? null,
      of?.text ?? null,
      cells?.text ?? null,
      choice?.text ?? null,
      choice?.genes?.text ?? null,
      renamed.length === 0 ? null : 'Renamed since the run',
    ].find(text => text !== null && text !== undefined) ?? null;
    for (const { line } of lines) {
      line.dataset.cellsUsed = !shown ? '' : used.sample !== null ? 'sample' : this._cellsUsedGenes != null ? 'genes' : of === null ? 'all' : 'some';
      line.dataset.cellChoice = choice?.method ?? '';
      line.dataset.stale = String(stale !== null);
      line.dataset.otherCells = String(apart !== null);
    }
    expanded?.modal._plotContainer.classList.toggle('analysis-result-stale', stale !== null);
    if (words === null) {
      for (const line of lines) line.set(null);
      return;
    }
    const facts = [];
    if (run?.state === 'running') facts.push(...run.rows);
    else if (run !== null) facts.push({ label: run.state === 'failed' ? 'Failed' : 'Canceled', value: run.sentence });
    if (stale !== null) facts.push({ label: 'Out of date', value: `${stale} ${this.runAgainWords()} to bring it up to date.`, tone: 'warning' });
    if (this._partsMissing) facts.push(PARTS_MISSING_FACT);
    facts.push(...(summary?.facts ?? []));
    for (const words of renamed) facts.push({ label: 'Renamed since', value: `${upperFirst(words)}.` });
    if (of !== null) facts.push({ label: 'Cells', value: `Computed on ${of.words}.` });
    if (apart !== null) facts.push({ label: 'Cells shown', value: `${apart.sentence} ${againWords(apart, `${apart.again ?? this.runAgainWords()} to have it of those.`, this.runAgainWords())}` });
    if (cells !== null && (of === null || used.sample !== null)) facts.push(this._firstPassFact() ?? { label: 'Cells', value: cells.detail });
    facts.push(...openCellFacts(choice));
    const actions = [...(summary?.actions ?? [])];
    if (choice?.genes !== null && choice?.genes !== undefined) {
      actions.push({ label: 'Read genes for more cells', onClick: () => { revealGeneReadControl(document); } });
    }
    const say = {
      text: words,
      announced: run?.state === 'running' && !ofFirstPass ? run.parts.announced : null,
      tone: run?.state === 'running' ? 'info' : mostPressingTone([
        run === null ? null : run.tone,
        ...facts.map(({ tone }) => tone),
      ]),
      facts,
      actions,
      press: run?.state === 'running' ? { label: 'Cancel', onClick: () => { this.cancelRun(); } }
        : run === null && (apart === null || apart.none) ? null : press,
    };
    for (const line of lines) line.set(say);
  }

  /**
   * Run request `requestId`'s computation as a cancellable job
   * (`app/jobs/cancellable-job.js`): its signal goes to every read and worker
   * task; Cancel (in the panel or the job's notification), a new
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
    this._followJob(job);
    return job;
  }

  /**
   * End `job` by the outcome of its request: a failure is said in the
   * panel and its notification (once), a cancellation is a calm
   * Canceled. The console has the error too, but for a refusal
   * (`shared/run-refusals.js`): the data have no such result to give, and
   * its sentence is all there is to it. Returns whether it failed.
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
    if (!isRunRefusal(/** @type {{code?: string}} */ (error)?.code)) console.error(`[${this.constructor.name}] ${job.title} failed:`, error);
    job.fail(error);
    return true;
  }

  /**
   * Say no more of a job that ended (the inputs changed): a running one stays.
   * @protected
   */
  _forgetRun() {
    if (this._shownJob?.running) return;
    this._shownJob = null;
    this._jobWatch?.forget();
  }

  /**
   * Run when the panel is shown again: a row of the panel is handed its
   * pages then (`AnalysisUIManager.switchToMode`), a folded window or a
   * closed section runs through the visibility gate.
   * @protected
   */
  _runOnceShown() {
    if (this._highlightGate !== null && this._container != null && !isPanelShown(this._container)) this._highlightGate.request();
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
      this._forgetRun();
      await this._hidePreview(invalidationRequestId);
      return;
    }
    // Where it cannot draw (its row closed, its window folded, the sidebar
    // hidden) no job starts: a plot's job waits for a place to draw in, and
    // a change of the open cells waits for every job
    // (`data/open-cells-work.js`). It runs when it is shown.
    if (!this.isShown()) {
      this._runOnceShown();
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
      const held = this._runReadsGenes() ? this.dataLayer?.whenGenesHeld?.(job.signal) ?? null : null;
      if (held !== null) {
        job.step('Reading the matrix');
        await held;
      }
      if (this._isCurrentAnalysisRequest(requestId)) await this._runAnalysis(requestId, job);
      if (this._isCurrentAnalysisRequest(requestId)) job.succeed();
      else job.cancel();
    } catch (err) {
      if (!this._isCurrentAnalysisRequest(requestId) || isCancellation(err)) {
        job.cancel();
        return;
      }
      // The panel's line and the job's notification say why; what the previous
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
    throw Object.assign(new Error('_runAnalysis() must be implemented by subclass'), { code: 'analysis-ui-run-missing' });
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
      throw new ContractError('analysis-busy-region', 'Analysis busy region must be an element');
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
    this._jobWatch?.destroy();
    this._jobWatch = null;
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
      this._expandedLine = null;

      if (this._container && (drawnIn.get(this._container) ?? this) === this) {
        try {
          this._container.innerHTML = '';
        } catch (error) {
          errors.push(error);
        }
      }

      this._chosenPages = null;
      this._lastResult = null;
      this._publishDerivedResultsSafely(null);
      this._currentPageData = null;
      this._isLoading = false;

      const failure = combineErrors(
        errors,
        'Analysis UI destruction failed'
      );
      if (failure) throw failure;
    }).then(resolveDestroy, rejectDestroy);
    void destroyTask.catch(() => {});
    return destroyTask;
  }
}

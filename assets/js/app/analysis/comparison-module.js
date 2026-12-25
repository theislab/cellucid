/**
 * Page Comparison & Multi-Page Analysis Module
 *
 * Main entry point that orchestrates the data layer, plot registry,
 * layout engine, and UI components.
 *
 * UI follows the same pattern as the Filtering section:
 * - Three separate dropdowns for categorical obs, continuous obs, and gene expression
 * - Selecting one clears the others (mutual exclusion)
 * - Auto-generates plot when valid selection is made (no "Run" button)
 * - Plot is shown in a popup/modal with customization options
 */

import { createDataLayer } from './data/data-layer.js';
import { resultKey } from './enrichment/enrichment-source.js';
import { createMultiVariableAnalysis } from './stats/multi-variable-analysis.js';
import { notices } from '../../utils/notices.js';
import { debugError } from './shared/debug-utils.js';
import { analysisViewSizes } from './shared/analysis-view-sizes.js';
import { setOwnDataProperty } from '../../utils/exact-record.js';
import { createGroup, createInfoTip } from '../ui/components/controls.js';

// The analyses (the one registry), the accordion's rows made from it, and each analysis's UI factory
import { ANALYSIS_MODES } from './options/analysis-modes.js';
import { analysisRows, rowsOf } from './options/analysis-rows.js';
import { createAnalysisUIManager } from './ui/analysis-ui-manager.js';
import { analysisFactoryOf } from './ui/analysis-types/factories.js';
import { createAnalysisWindowManager } from './ui/analysis-window-manager.js';
import { prefetchPlotly } from './plots/plotly-loader.js';

// Every plot type registered, in the order the panel offers them.
import './plots/types/index.js';
import { formatCount } from '../../utils/format-units.js';
import { isLeftOutResult } from './shared/analysis-result-session.js';
import { ContractError, combineErrors, failureDetails, sayFailure, throwCombined } from '../../utils/errors.js';
import { isCancellation } from '../../utils/abort.js';
import { GeneUnavailableError, describeUnavailableGene } from '../utils/gene-lookup.js';
import { promiseWithResolvers } from '../../utils/promise-resolvers.js';
import { lowerFirst } from '../../utils/text-case.js';
import { createListenerSet } from '../../utils/listener-set.js';
import { writeText } from '../utils/dom-utils.js';
import { createShape } from '../ui/components/shape.js';

/** @typedef {import('./ui/analysis-ui-manager.js').AnalysisUIManager} AnalysisUIManager */
/** @typedef {import('./options/analysis-rows.js').AnalysisRow} AnalysisRow */

/**
 * What draws a row of the accordion that is not an analysis (a Compute
 * family, the Computed list). The row's header, its (i) and its open state
 * are the accordion's; the renderer fills the region under the header.
 *
 * @typedef {object} AnalysisRowRenderer
 * @property {(container: HTMLElement) => void} mount - Fill the row's region.
 *   Called when the row first opens, and when it next opens after an `unmount`.
 * @property {(inSight: boolean) => void} [shown] - The row opened (after
 *   `mount`) or closed.
 * @property {(method: string) => void} [focusMethod] - Show the form of one of
 *   the row's methods and put the focus on its Run.
 * @property {() => void} unmount - Let go of what `mount` made: the open
 *   dataset is being replaced, the renderer is taken away, or the panel is
 *   leaving. The region is emptied after it.
 */

/**
 * Comparison Module class
 */
/** The button that opens and closes an analysis mode row. */
const headerOfModeItem = item => item.querySelector(':scope > .disclosure-header-row > .disclosure-header');

/**
 * Whether an analysis mode row is open. The header's `aria-expanded` is the
 * one record of that state; the region's `hidden` follows it.
 *
 * @param {Element} item - A `.analysis-mode` disclosure.
 * @returns {boolean}
 */
function isModeItemOpen(item) {
  return headerOfModeItem(item)?.getAttribute('aria-expanded') === 'true';
}

/**
 * Open or close one analysis mode row.
 *
 * @param {Element} item - A `.analysis-mode` disclosure.
 * @param {boolean} open
 */
function setModeItemOpen(item, open) {
  const header = headerOfModeItem(item);
  const content = item.querySelector(':scope > .analysis-mode-content');
  if (header !== null) header.setAttribute('aria-expanded', open ? 'true' : 'false');
  if (content !== null) content.hidden = !open;
}

export class ComparisonModule {
  /**
   * @param {Object} options
   * @param {Object} options.state - DataState instance
   * @param {HTMLElement} options.container - Container element
   * @param {(geneKey: string) => Promise<object|null>} options.colorByGene - The sidebar gene selector's
   * @param {readonly import('./options/analysis-rows.js').AnalysisRowSection[]} [options.rows] -
   *   The accordion's sections (`analysisRows(...)`); left out, the analyses alone.
   */
  constructor(options) {
    this.state = options.state;
    this.container = options.container;
    // The accordion's rows by id (`options/analysis-rows.js`), and what
    // draws each row that is not an analysis (`registerRowRenderer`).
    this._rowSections = options.rows ?? analysisRows();
    /** @type {Map<string, AnalysisRow>} */
    this._rows = new Map(rowsOf(this._rowSections).map(row => [row.id, row]));
    /** @type {Map<string, {renderer: AnalysisRowRenderer, mounted: boolean}>} */
    this._rowRenderers = new Map();
    /** Each counted row's header written again (`provideRowCount`), by row id. @type {Map<string, () => void>} */
    this._rowCounts = new Map();
    if (typeof options.colorByGene !== 'function') {
      throw new ContractError('comparison-color-by-gene', 'The analysis module needs colorByGene(geneKey), the sidebar gene selector\'s');
    }
    this._colorByGene = options.colorByGene;

    // Initialize components - DataLayer includes all enhanced features by default
    this.dataLayer = createDataLayer(this.state);

    // Advanced analysis modules (lazy initialized)
    this._multiVariableAnalysis = null;

    // Unified UI manager for all analysis types
    this._uiManager = null;

    // Floating windows created via "Copy" on analysis sub-accordions
    this._analysisWindowManager = null;

    // What runs an analysis that takes other steps first, and what one reads of Compute's results (`analysis/actions.js`).
    this._runRequester = null;
    this._figureAdder = null;
    this._computedResults = null;

    /** What reads an analysis's result (`onResultChange`). */
    this._resultListeners = createListenerSet('an analysis result');
    /** Which of the results that say something of every gene came after which (`cameAt`), by what each is known by. @type {WeakMap<Object, number>} */
    this._cameAt = new WeakMap();
    this._resultsCame = 0;

    // Current analysis mode (set during init)
    this._analysisMode = null;

    // Notification center
    this._notifications = notices;

    this._datasetReloadResetCount = 0;
    this._lastDatasetReloadReset = null;
    this._destroyPromise = null;
    this._datasetResetPromise = null;
    this._stateUnsubscribers = [];

    // What the analyses keep by choice (page values, marker runs, the state
    // runs keep in the workers) is counted and trimmed by the memory model
    // (`data/memory-budget.js`), each where it is held; nothing in flight is
    // invalidated and no analysis window is closed.
  }

  /**
   * Initialize the module
   */
  init() {
    if (!this.container) {
      debugError('ComparisonModule', 'Container element not found');
      return;
    }

    const accordionContent = this.container.querySelector('.accordion-content');
    if (!accordionContent) {
      debugError('ComparisonModule', 'Accordion content not found');
      return;
    }

    // The accordion (minimalist design): the sections of the row registry,
    // one disclosure a row, grouped by what the rows are asked of.
    this._modeToggleContainer = document.createElement('div');
    this._modeToggleContainer.className = 'analysis-mode-sections';
    for (const section of this._rowSections) {
      const group = createGroup({ title: section.title });
      group.root.classList.add('analysis-mode-section');
      const list = document.createElement('div');
      list.className = 'disclosure-list analysis-mode-list';
      for (const row of section.rows) list.appendChild(this._drawRow(row));
      group.body.appendChild(list);
      this._modeToggleContainer.appendChild(group.root);
    }
    accordionContent.appendChild(this._modeToggleContainer);

    // A native button answers click, Enter, and Space with one click event.
    // One delegated listener serves every header and every copy button.
    this._modeToggleContainer.addEventListener('click', (e) => {
      const target = e.target instanceof Element ? e.target : null;
      const copyBtn = target?.closest('.analysis-mode-copy-btn') ?? null;
      if (copyBtn !== null && this._modeToggleContainer.contains(copyBtn)) {
        e.preventDefault();
        e.stopPropagation();
        this._copyModeToWindow(copyBtn);
        return;
      }
      // Only a row's own header opens and closes it: the disclosures inside
      // a row's form (Clustering, for one) are headers too, and their clicks
      // bubble through this list.
      const header = target?.closest(
        '.analysis-mode > .disclosure-header-row > .disclosure-header'
      ) ?? null;
      if (header === null || !this._modeToggleContainer.contains(header)) return;
      const item = header.closest('.analysis-mode');
      if (!item) return;
      this._setAnalysisMode(item.dataset.mode);
      this._keepHeaderInView(item.dataset.mode);
      // The person opened (or closed) a row: a step.
      const open = this._getOpenMode();
      this.recordAnalysisChange(null, open === null ? 'close' : 'open', { mode: open ?? item.dataset.mode });
    });

    // The analyses' regions, by mode: where the UI manager makes each one.
    const containerMap = {};
    for (const mode of ANALYSIS_MODES) {
      setOwnDataProperty(containerMap, mode.id, this._rowRegion(mode.id));
    }

    // Create unified UI manager with accordion containers
    this._uiManager = createAnalysisUIManager({
      containerMap,
      dataLayer: this.dataLayer,
      comparisonModule: this
    });

    // Every analysis of the registry, each made by its factory.
    this._registerAnalysisTypes();

    // Initialize containers for all types
    this._uiManager.initContainers();

    // Floating analysis windows: allow copying sub-accordion items into detached panels
    this._analysisWindowManager = createAnalysisWindowManager({
      comparisonModule: this,
      uiManager: this._uiManager,
      sidebar: document.getElementById('sidebar')
    });

    // No mode is made until it is first opened or used (`getPanelUI`), so the
    // panel as it starts exports nothing opened (`exportSessionState`): the
    // value the `analysis` state domain holds before this code arrived.
    this._subscribeToStateChanges();
  }

  /**
   * Subscribe to shared page/highlight state with exact teardown ownership.
   * @private
   */
  _subscribeToStateChanges() {
    if (typeof this.state?.on !== 'function') return;
    if (!Array.isArray(this._stateUnsubscribers)) {
      throw new ContractError('comparison-subscriptions-list',
        'Comparison state subscription ownership must be an array'
      );
    }
    if (this._stateUnsubscribers.length !== 0) {
      throw Object.assign(new Error('Comparison state subscriptions are already active'), { code: 'comparison-subscriptions-active' });
    }
    const subscriptions = [
      ['page:changed', () => this.onPagesChanged()],
      ['highlight:changed', () => this.onHighlightChanged()],
      ['visibility:changed', () => this.onCellVisibilityChanged()],
      ['genes:listed', () => this.onGenesListed()],
      ['field:changed', () => this.onFieldsChanged()],
      ['colors:changed', () => this.onColorsChanged()]
    ];
    try {
      for (const [eventName, handler] of subscriptions) {
        const unsubscribe = this.state.on(eventName, handler);
        if (typeof unsubscribe !== 'function') {
          if (typeof this.state.off === 'function') {
            this.state.off(eventName, handler);
          }
          throw new ContractError('comparison-subscription-unsubscribe',
            `Comparison state subscription "${eventName}" must return an unsubscribe function`
          );
        }
        this._stateUnsubscribers.push(unsubscribe);
      }
    } catch (error) {
      const cleanupErrors = [error];
      for (const unsubscribe of this._stateUnsubscribers.splice(0)) {
        try {
          unsubscribe();
        } catch (cleanupError) {
          cleanupErrors.push(cleanupError);
        }
      }
      if (cleanupErrors.length === 1) throw error;
      throw new AggregateError(
        cleanupErrors,
        'Comparison state subscription setup failed'
      );
    }
  }

  /**
   * One accordion row: a native disclosure button as its header, with the
   * (i) that says what the row does and, for an analysis, the copy action as
   * the header's siblings (never nested in it, so each control stays
   * operable and announced), then the region the header shows and hides.
   *
   * @param {AnalysisRow} row
   * @returns {HTMLDivElement}
   * @private
   */
  _drawRow(row) {
    const analysis = row.kind === 'analysis';
    const item = document.createElement('div');
    item.className = 'disclosure analysis-mode';
    item.dataset.mode = row.id;

    const headerRow = document.createElement('div');
    headerRow.className = 'disclosure-header-row';
    const header = document.createElement('button');
    header.type = 'button';
    header.id = `analysis-header-${row.id}`;
    header.className = 'disclosure-header';
    header.setAttribute('aria-expanded', 'false');
    header.setAttribute('aria-controls', `analysis-panel-${row.id}`);
    const title = document.createElement('span');
    title.className = 'disclosure-title';
    title.textContent = row.title;
    const chevron = document.createElement('span');
    chevron.className = 'disclosure-chevron';
    chevron.setAttribute('aria-hidden', 'true');
    header.append(title, chevron);
    const about = lowerFirst(row.title);
    const info = createInfoTip({ tip: row.tip, label: analysis ? `About ${about} analysis` : `About ${about}` });
    headerRow.append(header, info.button);
    if (analysis) {
      // Only an analysis opens in a floating window.
      const copy = document.createElement('button');
      copy.type = 'button';
      copy.className = 'analysis-mode-copy-btn accordion-copy-btn';
      copy.append(createShape('squares'));
      copy.setAttribute('aria-label', `Copy ${row.title} analysis window`);
      copy.title = `Copy ${row.title} analysis window`;
      headerRow.append(copy);
    }

    const region = document.createElement('div');
    region.className = 'disclosure-content analysis-mode-content';
    region.id = `analysis-panel-${row.id}`;
    region.dataset.mode = row.id;
    region.setAttribute('role', 'region');
    region.setAttribute('aria-labelledby', header.id);
    region.hidden = true;
    // A renderer fills its region when the row opens, as an analysis does,
    // so its controls are no part of the page's control inventory either
    // (`AnalysisUIManager.initContainers` says why, and marks the analyses').
    if (!analysis) region.setAttribute('data-state-serializer-skip', 'true');

    item.append(headerRow, info.popover, region);
    return item;
  }

  /**
   * The region under a row's header.
   * @param {string} rowId
   * @returns {HTMLElement}
   * @private
   */
  _rowRegion(rowId) {
    return /** @type {HTMLElement} */ (this._modeToggleContainer.querySelector(`#analysis-panel-${rowId}`));
  }

  /**
   * Register every analysis of the registry with the UI manager, each with
   * the factory that draws it (an analysis without one is refused by name).
   * @private
   */
  _registerAnalysisTypes() {
    for (const mode of ANALYSIS_MODES) {
      this._uiManager.register({
        id: mode.id,
        name: mode.title,
        factory: analysisFactoryOf(mode)
      });
    }
  }

  // ===========================================================================
  // Rows that are not analyses
  // ===========================================================================

  /** The accordion's rows, in the order they are drawn. */
  getRows() {
    return rowsOf(this._rowSections);
  }

  /**
   * Have a row's header say how many things the row holds ("Computed (3)"),
   * and no number while it holds none, open or closed: so it is told here
   * and not by the row's renderer, which exists only once the row was opened.
   * `count` is asked now, whenever the function returned is called, and when
   * another dataset is shown.
   *
   * @param {string} rowId
   * @param {() => number} count
   * @returns {() => void} Counts again
   */
  provideRowCount(rowId, count) {
    const row = this._rows.get(rowId);
    if (row === undefined || row.kind === 'analysis') throw Object.assign(new Error(`The Analysis accordion has no row "${rowId}" that counts what it holds`), { code: 'analysis-row-count-missing' });
    const show = () => {
      const title = this._modeToggleContainer?.querySelector(`#analysis-header-${rowId} .disclosure-title`);
      const held = count();
      if (title) writeText(title, held === 0 ? row.title : `${row.title} (${formatCount(held)})`);
    };
    this._rowCounts.set(rowId, show);
    show();
    return show;
  }

  /**
   * Give a row that is not an analysis what draws it. A row open already
   * (a restored state opened it before its code arrived) is mounted at once.
   *
   * @param {string} rowId
   * @param {AnalysisRowRenderer} renderer
   * @returns {() => void} Takes the renderer away, unmounting what it mounted.
   */
  registerRowRenderer(rowId, renderer) {
    const row = this._rows.get(rowId);
    if (row === undefined) throw Object.assign(new Error(`The Analysis accordion has no row "${rowId}"`), { code: 'analysis-row-unknown' });
    if (row.kind === 'analysis') {
      throw Object.assign(new Error(`The row "${rowId}" is an analysis: its factory draws it (ui/analysis-types/factories.js)`), { code: 'analysis-row-is-analysis' });
    }
    if (typeof renderer?.mount !== 'function' || typeof renderer.unmount !== 'function'
      || (renderer.shown !== undefined && typeof renderer.shown !== 'function')) {
      throw new ContractError('analysis-row-renderer', `The renderer of the row "${rowId}" needs mount(container) and unmount(), and may have shown(inSight)`);
    }
    if (this._rowRenderers.has(rowId)) throw Object.assign(new Error(`The row "${rowId}" already has a renderer`), { code: 'analysis-row-renderer-twice' });
    const entry = { renderer, mounted: false };
    this._rowRenderers.set(rowId, entry);
    if (this._getOpenMode() === rowId) this._showRendererRow(rowId);
    return () => {
      if (this._rowRenderers.get(rowId) !== entry) return;
      this._rowRenderers.delete(rowId);
      this._unmountRow(rowId, entry);
    };
  }

  /**
   * A row a renderer draws came into sight: mounted first when it is not.
   * A row whose renderer has not been registered yet shows its empty region
   * until it is (`registerRowRenderer` mounts an open row).
   * @param {string} rowId
   * @private
   */
  _showRendererRow(rowId) {
    const entry = this._rowRenderers.get(rowId);
    if (entry === undefined) return;
    if (!entry.mounted) {
      entry.renderer.mount(this._rowRegion(rowId));
      entry.mounted = true;
    }
    entry.renderer.shown?.(true);
  }

  /**
   * Unmount a row's renderer and empty its region; nothing when it is not mounted.
   * @param {string} rowId
   * @param {{renderer: AnalysisRowRenderer, mounted: boolean}} entry
   * @private
   */
  _unmountRow(rowId, entry) {
    if (!entry.mounted) return;
    entry.mounted = false;
    try {
      entry.renderer.unmount();
    } finally {
      this._rowRegion(rowId)?.replaceChildren();
    }
  }

  /**
   * Copy one analysis mode into a floating window, sized from its row.
   *
   * @param {HTMLButtonElement} btn - The row's copy button.
   */
  _copyModeToWindow(btn) {
    const item = btn.closest('.analysis-mode');
    if (!item) return;

    const mode = item.dataset.mode;
    const header = item.querySelector('.disclosure-header');
    const sourceRect = header?.getBoundingClientRect?.() || item.getBoundingClientRect();
    const sectionRect = btn.closest('details.accordion-section')?.getBoundingClientRect?.();
    const itemRect = item.getBoundingClientRect();
    const isExpanded = isModeItemOpen(item);
    const headerTitle = header?.querySelector?.('.disclosure-title')?.textContent?.trim?.() || '';

    try {
      // A mode whose data is missing shows a notice, not a form, so there are
      // no settings to copy: say why instead of opening a window (and leave
      // the panel as it was: checking makes no state).
      const data = this.readPanelUI(mode, ui => ui?.validateDataRequirements());
      if (data?.valid === false) {
        this._notifications.info(data.error, { category: 'analysis' });
        return;
      }
      const creation = this._analysisWindowManager?.copyFromEmbedded?.(
        mode,
        {
          sourceRect,
          preferredSize: {
            width: sectionRect?.width ?? itemRect.width,
            height: isExpanded ? itemRect.height : undefined
          },
          headerTitle
        }
      );
      // The person opened the mode in a window: a step once it stands,
      // holding what its analysis's first update changes.
      void Promise.resolve(creation).then(windowId => {
        if (typeof windowId !== 'string') return;
        this.recordAnalysisChange(null, 'window-open', { mode }, { after: this._analysisWindowManager.whenWindowSettled(windowId) });
      }, () => {});
      if (creation && typeof creation.then === 'function') {
        void creation.catch(error => {
          console.error(
            '[ComparisonModule] Analysis window creation failed:',
            error
          );
          this._notifications.error(
            `Could not create the analysis window: ${sayFailure(error)}`,
            { ...failureDetails(error), category: 'analysis', title: 'Analysis window error' }
          );
        });
      }
    } catch (error) {
      console.error(
        '[ComparisonModule] Analysis window creation failed:',
        error
      );
      this._notifications.error(
        `Could not create the analysis window: ${sayFailure(error)}`,
        { ...failureDetails(error), category: 'analysis', title: 'Analysis window error' }
      );
    }
  }

  /**
   * Bring a row's header into view where it is not: the row open until now
   * closed above it, and everything below moved up by its height. The header
   * and not the row, as a row taller than the window already fills it.
   *
   * @param {string} mode - A row's id
   */
  _keepHeaderInView(mode) {
    this._modeToggleContainer
      ?.querySelector(`.analysis-mode[data-mode="${mode}"] > .disclosure-header-row`)
      ?.scrollIntoView?.({ block: 'nearest' });
  }

  /**
   * Bring a row to the top of the view, with the keyboard on its header:
   * what leads to it from elsewhere (the find field).
   *
   * @param {string} mode - A row's id
   */
  focusRow(mode) {
    const header = /** @type {HTMLElement|null|undefined} */ (
      this._modeToggleContainer?.querySelector(`.analysis-mode[data-mode="${mode}"] > .disclosure-header-row > .disclosure-header`));
    header?.focus({ preventScroll: true });
    header?.scrollIntoView({ block: 'start' });
  }

  /**
   * Toggle a row of the accordion, an analysis or not
   *
   * Accordion behavior:
   * - Clicking a closed item opens it and closes all others
   * - Clicking an already-open item closes it (toggle)
   * - Zero or one item can be open at a time
   *
   * ARIA: Updates aria-expanded attributes for screen reader accessibility
   *
   * @param {string} mode - A row's id (an analysis's mode id, or the id of a row a renderer draws)
   */
  _setAnalysisMode(mode) {
    const allItems = this._modeToggleContainer.querySelectorAll('.analysis-mode');
    const clickedItem = this._modeToggleContainer.querySelector(
      `.analysis-mode[data-mode="${mode}"]`
    );

    // IMPORTANT: Check if clicked item is ALREADY open BEFORE any DOM changes
    const isAlreadyOpen = clickedItem !== null && isModeItemOpen(clickedItem);
    const openBefore = this._getOpenMode();

    // Close ALL accordion items: aria-expanded and the region's `hidden`
    // are the one record of the open state.
    allItems.forEach(item => setModeItemOpen(item, false));
    // The row open until now closes either way (toggled, or replaced): a
    // renderer's row is told so.
    if (openBefore !== null) this._rowRenderers.get(openBefore)?.renderer.shown?.(false);

    // Toggle behavior: only open if it wasn't already open
    if (!isAlreadyOpen && clickedItem && this._rows.get(mode).kind !== 'analysis') {
      // A row a renderer draws: no analysis is the active one while it is open.
      setModeItemOpen(clickedItem, true);
      this._analysisMode = null;
      this._uiManager.clearActiveMode();
      this._showRendererRow(mode);
    } else if (!isAlreadyOpen && clickedItem) {
      setModeItemOpen(clickedItem, true);
      // Every analysis draws with Plotly: it loads while this one is set up.
      prefetchPlotly();

      // Only switch UI manager when actually opening a new/different mode
      if (mode !== this._analysisMode) {
        this._analysisMode = mode;
        this._uiManager.switchToMode(mode);
      }
      // Notify UI that it's now visible (triggers pending updates)
      this._uiManager.onVisibilityChanged(true);
    } else {
      // Item was toggled closed - clear the active mode
      this._analysisMode = null;
      this._uiManager.clearActiveMode();
    }
  }

  // ===========================================================================
  // Event Handlers (Page/Highlight Changes)
  // ===========================================================================

  /** The pages changed (one added, removed, renamed, recolored, shown): the analyses follow, in the panel and in every window. */
  onPagesChanged() {
    // A page under another name is the same page: first, so nothing takes it for another one.
    this._uiManager.followRenames();
    this._analysisWindowManager.followRenames();
    this._uiManager.onPagesChanged();
    this._analysisWindowManager.onPagesChanged();
  }

  /** The pages hold other cells: the analyses follow, in the panel and in every window. */
  onHighlightChanged() {
    this._uiManager.onHighlightChanged();
    this._analysisWindowManager.onHighlightChanged();
  }

  /**
   * The shown cells changed (a filter): an analysis scoped to "Visible cells"
   * reads other cells now, in the panel and in every window.
   */
  onCellVisibilityChanged() {
    this._uiManager.onCellVisibilityChanged();
    this._analysisWindowManager.onCellVisibilityChanged();
  }

  /**
   * The gene list of the dataset shown was read after its first view (or
   * could not be): every analysis that showed its genes loading lists them,
   * in the panel and in every window.
   */
  onGenesListed() {
    this._uiManager.onGenesListed();
    this._analysisWindowManager.onGenesListed();
  }

  /**
   * A field was created, renamed, deleted, replaced under its key or had its
   * categories edited: what the data layer kept of the fields' values is let
   * go, and every analysis offers the fields there are now, with their
   * categories read again, in the panel and in every window.
   */
  onFieldsChanged() {
    this.dataLayer.forgetObsFieldValues();
    this._uiManager.onFieldsChanged();
    this._analysisWindowManager.onFieldsChanged();
  }

  /** A field's colors changed: the results drawn in them follow, in the panel and in every window. */
  onColorsChanged() {
    this._uiManager.onColorsChanged();
    this._analysisWindowManager.onColorsChanged();
  }

  // ===========================================================================
  // Configuration & Hooks
  // ===========================================================================

  /**
   * Get the AnalysisWindowManager instance (if initialized).
   *
   * Session bundle restore uses this to reopen floating analysis windows from
   * descriptors without reaching into private fields.
   *
   * @returns {any|null}
   */
  // ===========================================================================
  // Actions (`analysis/actions.js`)
  // ===========================================================================

  /**
   * How the open dataset is named in a result's provenance
   * (`shared/result-provenance.js`): `() => {id, method, seed}`, given by
   * the page, which knows the dataset's source.
   * @param {(() => ({id: string|null, method: string|null, seed: number|null}|null))|null} describe
   */
  setOpenDatasetDescriber(describe) {
    this._describeOpenDataset = describe;
  }

  /** The open dataset as a result's provenance names it, or null. */
  describeOpenDataset() {
    return this._describeOpenDataset?.() ?? null;
  }

  /**
   * Who records the changes a person makes in the analyses as steps
   * (`(ui, kind, detail, {after}) => void`, `analysis/actions.js`), or null.
   */
  setChangeRecorder(recorder) {
    this._changeRecorder = recorder;
  }

  /**
   * A change a person made in an analysis (`kind`: open, close,
   * window-open, window-copy, window-close, window-place, pages, set, view;
   * `ui` the analysis it was made in, null for the panel's own controls).
   * `options.after`: the work the change set off, recorded once it settles.
   */
  recordAnalysisChange(ui, kind, detail, options) {
    this._changeRecorder?.(ui, kind, detail, options);
  }

  /**
   * Who runs an analysis for the page's own controls (`(at, options,
   * {signal, show, readyToRun}) => Promise`: its actions dispatched,
   * `analysis/actions.js`), or null. `at`: where it stands (`locateUI`).
   */
  setRunRequester(requester) {
    this._runRequester = requester;
  }

  /**
   * Run an analysis from the page: Run, Run again, and what a result
   * advises. The one way to it: `analysis.run`, dispatched as anyone's, after
   * the analysis's own `set` where `options` are given (what the advice sets):
   * a step of each, which one Undo takes back together. Resolves when it ends;
   * what fails is said where it was dispatched, and options that cannot run
   * stay set, the reason on the Run row.
   * @param {object} ui
   * @param {Object|null} [options]
   * @param {{signal?: AbortSignal|null}} [how] - Stops the step under way and those to come
   * @returns {Promise<unknown>}
   */
  requestRun(ui, options = null, { signal = null } = {}) {
    return this._requestRun(this.locateUI(ui), options, { signal, show: false, readyToRun: () => ui.readyToRun() });
  }

  /**
   * Open an analysis's row with these options and run it where they can run,
   * at one press of another's result: the steps of `requestRun`.
   * @param {string} modeId
   * @param {Object} options
   * @returns {Promise<unknown>}
   */
  openAndRun(modeId, options) {
    return this._requestRun({ modeId, where: 'panel' }, options, { signal: null, show: true, readyToRun: () => this.getUI(modeId).readyToRun() });
  }

  /** @private */
  _requestRun(at, options, how) {
    if (typeof this._runRequester !== 'function') throw Object.assign(new Error('The analyses cannot run actions on this page yet'), { code: 'analysis-actions-unavailable' });
    return at === null ? Promise.resolve(null) : this._runRequester(at, options, how);
  }

  /** Who adds an analysis's plot to the figure page (`(ui, how) => Promise`: `figure.panel.add` dispatched for it, `analysis/actions.js`), or null. */
  setFigureAdder(adder) {
    this._figureAdder = adder;
  }

  /**
   * A person's Add to figure of the plot an analysis shows. Resolves with
   * what the action answered, or null when it failed, which `onFailure` heard.
   * @param {object} ui
   * @param {{onFailure: (sentence: string, error: unknown) => void}} how
   * @returns {Promise<{outcome: {letter: string|null, title: string}}|null>}
   */
  addToFigure(ui, how) {
    if (typeof this._figureAdder !== 'function') throw Object.assign(new Error('The analyses cannot run actions on this page yet'), { code: 'analysis-actions-unavailable' });
    return this._figureAdder(ui, how);
  }

  /**
   * What an analysis reads of the computed data (`analysis/actions.js`):
   * `{value(), statusOf(id), subscribe(listener), arraysRead(analysis, options), arraysOf(refs), codeOfMatrix(matrix), partsMissing(), askForMissing({signal}), read(result, element, {signal}), readUns(path, {modality, signal}), ownGroups(result, role, {signal})}`, or null.
   */
  setComputedResults(link) {
    this._computedResults = link;
  }

  /** The computed data as an analysis reads it (`setComputedResults`); null before it is given. */
  computedResults() {
    return this._computedResults ?? null;
  }

  /** What gives the history in use (`app/history/history.js`), whose earlier results an analysis may read; null: none. @param {(() => any)|null} getHistory */
  setHistoryReader(getHistory) {
    this._getHistory = getHistory;
  }

  /** The history in use, or null before the page has one (`setHistoryReader`). */
  history() {
    return this._getHistory?.() ?? null;
  }

  /**
   * Hear when an analysis's shown result may be another one, or current or
   * out of date where it was not: an analysis that reads the result of
   * another (Enrichment) follows it by this.
   * @param {(ui: object) => void} listener - Told the analysis
   * @returns {() => void} Stops hearing
   */
  onResultChange(listener) {
    return this._resultListeners.add(listener);
  }

  /** An analysis's shown result, or whether it is current, may have changed (`FormBasedAnalysisUI`). */
  announceResult(ui) {
    const tested = ui.testedGenes();
    if (tested !== null && this.cameAt(tested) === 0) this._cameAt.set(resultKey(tested.analysis, tested.result), this._resultsCame += 1);
    this._resultListeners.notify(ui);
  }

  /**
   * The place of a result of tested genes among those the panel has held, the
   * later the higher: a run's, or one a session or the history put back; 0 of
   * one it has not.
   * @param {{analysis: 'markers'|'differential', result: any}} tested - What an analysis hands over (`testedGenes`)
   * @returns {number}
   */
  cameAt({ analysis, result }) {
    return this._cameAt.get(resultKey(analysis, result)) ?? 0;
  }

  /** The row open in the panel (an analysis's mode id, or the id of a row a renderer draws), or null. */
  getOpenMode() {
    return this._getOpenMode();
  }

  /**
   * Open a row of the panel by its id (no change when it is open). From a
   * button of the row this folds ("Open Marker genes" in Enrichment), the
   * focus goes on to the header of the row opened, or to the Run of the
   * method asked for, in a row of several.
   *
   * @param {string} modeId
   * @param {string|null} [method]
   */
  openMode(modeId, method = null) {
    if (!this._rows.has(modeId)) throw Object.assign(new Error(`The Analysis accordion has no row "${modeId}"`), { code: 'analysis-row-unknown' });
    this._openRow(modeId);
    if (method !== null) this._rowRenderers.get(modeId)?.renderer.focusMethod?.(method);
  }

  /** @private */
  _openRow(modeId) {
    if (this._getOpenMode() === modeId) return;
    const focused = this._modeToggleContainer.querySelector(':focus');
    this._setAnalysisMode(modeId);
    if (focused === null || focused.closest('.analysis-mode-content[hidden]') === null) return;
    const opened = this._modeToggleContainer.querySelector(`.analysis-mode[data-mode="${modeId}"]`);
    if (opened !== null) headerOfModeItem(opened)?.focus();
  }

  /** Close the row open in the panel (no change when none is). */
  closeOpenMode() {
    const open = this._getOpenMode();
    if (open !== null) this._setAnalysisMode(open);
  }

  /** What of the options forms in the panel is open, by mode (`AnalysisUIManager.exportFolds`). */
  exportFolds() {
    return this._uiManager.exportFolds();
  }

  /** Open and fold the panel's options forms as `exportFolds` gave them (`AnalysisUIManager.applyFolds`). */
  applyFolds(folds) {
    this._uiManager.applyFolds(folds);
  }

  /** The panel's analysis of a mode, made on first use (what a change uses). */
  getPanelUI(modeId) {
    return this._uiManager.getUI(modeId);
  }

  /** Whether the state holds nothing of the panel's analysis of a mode (`AnalysisUIManager.isUntouched`). */
  isUntouched(modeId) {
    return this._uiManager.isUntouched(modeId);
  }

  /** Set the panel's analysis of a mode, which nobody chose anything in, to what it had opened with (`AnalysisUIManager.openAs`). */
  openPanelAs(modeId, options) {
    this._uiManager.openAs(modeId, options);
  }

  /**
   * Read the panel's analysis of a mode without leaving state behind: a mode
   * the panel never made counts as never opened (`exportSessionState` leaves
   * it out), so it is made for the read and unmade in the same task
   * (`releaseMode` unmakes it at once and lets it go after), opening with its
   * opening settings when it is next used. The read is synchronous, so
   * nothing else can run between the making and the unmaking (another
   * action cannot start using the mode the read made): a read never changes
   * the `analysis` state domain.
   *
   * @template T
   * @param {string} modeId
   * @param {(ui: object) => T} read - synchronous
   * @returns {T}
   */
  readPanelUI(modeId, read) {
    const uiManager = this._uiManager;
    const made = uiManager.isInitialized(modeId);
    const ui = uiManager.getUI(modeId);
    try {
      const value = read(ui);
      if (value !== null && typeof value?.then === 'function') {
        throw new ContractError('analysis-read-synchronous', `A read of the analysis "${modeId}" must be synchronous, so the panel is as it was when it ends`);
      }
      return value;
    } finally {
      if (!made && uiManager.isInitialized(modeId) && this._getOpenMode() !== modeId) {
        uiManager.releaseMode(modeId).catch(error => console.error(`[ComparisonModule] Releasing the analysis "${modeId}" after a read failed:`, error));
      }
    }
  }

  /** The panel's analyses made so far, by mode. */
  listPanelUIs() {
    return [...this._uiManager._uis].filter(([, entry]) => entry.initialized && entry.ui)
      .map(([modeId, entry]) => ({ modeId, ui: entry.ui }));
  }

  /**
   * Where an analysis stands: its mode, and `'panel'` or its window's
   * number (`AnalysisWindowManager.listWindows`); null when it is neither.
   */
  locateUI(ui) {
    for (const entry of this._analysisWindowManager?.listWindows?.() ?? []) {
      if (entry.ui === ui) return { modeId: entry.modeId, where: entry.number };
    }
    for (const { modeId, ui: panelUi } of this.listPanelUIs()) {
      if (panelUi === ui) return { modeId, where: 'panel' };
    }
    return null;
  }

  getAnalysisWindowManager() {
    return this._analysisWindowManager || null;
  }

  // ===========================================================================
  // Lifecycle
  // ===========================================================================

  /**
   * Cleanup and destroy the module
   * @returns {Promise<void>}
   */
  destroy() {
    if (this._destroyPromise != null) return this._destroyPromise;
    const stateSubscriptionErrors = [];
    const stateUnsubscribers = this._stateUnsubscribers;
    this._stateUnsubscribers = [];
    if (stateUnsubscribers !== undefined && stateUnsubscribers !== null) {
      if (!Array.isArray(stateUnsubscribers)) {
        stateSubscriptionErrors.push(
          new ContractError('comparison-subscriptions-list',
            'Comparison state subscription ownership must be an array'
          )
        );
      } else {
        for (const unsubscribe of stateUnsubscribers) {
          if (typeof unsubscribe !== 'function') {
            stateSubscriptionErrors.push(
              new ContractError('comparison-subscription-cleanup',
                'Comparison state subscription cleanup must be a function'
              )
            );
            continue;
          }
          try {
            unsubscribe();
          } catch (error) {
            stateSubscriptionErrors.push(error);
          }
        }
      }
    }
    // The rows renderers drew leave with the panel.
    const rowErrors = [];
    for (const [rowId, entry] of this._rowRenderers) {
      try {
        this._unmountRow(rowId, entry);
      } catch (error) {
        rowErrors.push(error);
      }
    }
    this._rowRenderers.clear();
    this._rowCounts.clear();
    const windowManager = this._analysisWindowManager;
    const uiManager = this._uiManager;
    const dataLayer = this.dataLayer;
    const datasetResetTask = this._datasetResetPromise;

    this._destroyPromise = Promise.resolve().then(async () => {
      const errors = [...stateSubscriptionErrors, ...rowErrors];

      // A dataset reset owns both managers until it has fully settled. Retire
      // those managers only after that owner releases them; otherwise destroy()
      // can race reset-owned close/reset work on the same child instances.
      if (datasetResetTask != null) {
        try {
          await datasetResetTask;
        } catch (error) {
          errors.push(error);
        }
      }

      const ownerTasks = [];
      if (windowManager !== null && windowManager !== undefined) {
        if (typeof windowManager.closeAll !== 'function') {
          errors.push(
            new ContractError('comparison-window-manager-close',
              'AnalysisWindowManager must implement closeAll()'
            )
          );
        } else {
          try {
            ownerTasks.push(windowManager.closeAll());
          } catch (error) {
            errors.push(error);
          }
        }
      }
      if (uiManager !== null && uiManager !== undefined) {
        if (typeof uiManager.destroy !== 'function') {
          errors.push(
            new ContractError('comparison-ui-manager-destroy', 'AnalysisUIManager must implement destroy()')
          );
        } else {
          try {
            ownerTasks.push(uiManager.destroy());
          } catch (error) {
            errors.push(error);
          }
        }
      }
      const ownerOutcomes = await Promise.allSettled(ownerTasks);
      errors.push(
        ...ownerOutcomes
          .filter(outcome => outcome.status === 'rejected')
          .map(outcome => outcome.reason)
      );

      if (dataLayer !== null && dataLayer !== undefined) {
        if (typeof dataLayer.destroy !== 'function') {
          errors.push(
            new ContractError('comparison-data-layer-destroy', 'Comparison DataLayer must implement destroy()')
          );
        } else {
          try {
            await dataLayer.destroy();
          } catch (error) {
            errors.push(error);
          }
        }
      }

      this._analysisWindowManager = null;
      this._uiManager = null;
      this.dataLayer = null;
      this._multiVariableAnalysis = null;

      throwCombined(errors, 'Comparison module destruction failed');
    });
    void this._destroyPromise.catch(() => {});
    return this._destroyPromise;
  }

  // =========================================================================
  // Advanced Analysis Features
  // =========================================================================

  /**
   * Get multi-variable analysis module (lazy initialization)
   * @returns {Object} MultiVariableAnalysis instance
   */
  get multiVariableAnalysis() {
    if (!this._multiVariableAnalysis) {
      this._multiVariableAnalysis = createMultiVariableAnalysis(this.dataLayer);
    }
    return this._multiVariableAnalysis;
  }

  /**
   * Get cache statistics from enhanced data layer
   * @returns {Object}
   */
  getCacheStats() {
    return this.dataLayer.getCacheStats();
  }

  /**
   * Clear all caches
   */
  clearCaches() {
    this.dataLayer.clearAllCaches();
  }

  /** How many analyses show a result, in the panel and in windows. */
  resultsShown() {
    return [...this._uiManager.madeUIs(), ...this._analysisWindowManager.listWindows().map(({ ui }) => ui)].filter(ui => ui.showsResult()).length;
  }

  /**
   * Reset analysis UI + caches after an in-place dataset reload.
   *
   * In-place reload keeps the JS context alive (notably `local-user` datasets),
   * so analysis UIs and caches that assume dataset-stable identities must be
   * cleared to avoid cross-dataset state bleed.
   *
   * @param {object} options
   * @param {string} options.reason
   */
  resetForDatasetReload(options) {
    if (!options || typeof options !== 'object' || Array.isArray(options)) {
      throw new ContractError('comparison-reset-options', 'Dataset reload reset options must be an object');
    }
    const { reason } = options;
    if (
      typeof reason !== 'string' ||
      reason.length === 0 ||
      reason !== reason.trim()
    ) {
      throw new ContractError('comparison-reset-reason',
        'Dataset reload reset reason must be one exact non-empty string'
      );
    }
    if (this._destroyPromise != null) {
      throw Object.assign(new Error('Cannot reset a destroyed ComparisonModule'), { code: 'comparison-destroyed' });
    }
    if (this._datasetResetPromise != null) {
      return this._datasetResetPromise;
    }
    if (!Number.isSafeInteger(this._datasetReloadResetCount)) {
      throw new ContractError('comparison-reset-count', 'Dataset reload reset count must be a safe integer');
    }
    const windowManager = this._analysisWindowManager;
    const uiManager = this._uiManager;
    const dataLayer = this.dataLayer;
    if (
      windowManager !== null &&
      windowManager !== undefined &&
      typeof windowManager.closeAll !== 'function'
    ) {
      throw new ContractError('comparison-window-manager-close', 'AnalysisWindowManager must implement closeAll()');
    }
    if (
      uiManager !== null &&
      uiManager !== undefined &&
      (
        typeof uiManager.clearActiveMode !== 'function' ||
        typeof uiManager.reset !== 'function'
      )
    ) {
      throw new ContractError('comparison-ui-manager-reset',
        'AnalysisUIManager must implement clearActiveMode() and reset()'
      );
    }
    if (
      dataLayer === null ||
      dataLayer === undefined ||
      typeof dataLayer.resetForDatasetReload !== 'function'
    ) {
      throw new ContractError('comparison-data-layer-reset',
        'Dataset reload requires DataLayer.resetForDatasetReload()'
      );
    }
    if (typeof this.onPagesChanged !== 'function') {
      throw new ContractError('comparison-on-pages-changed', 'ComparisonModule.onPagesChanged() is required');
    }

    // Publish the reset owner before touching any child or DOM surface.
    // closeAll(), reset(), and even a classList implementation can reenter
    // destroy(); that destruction must capture and drain this exact task.
    const { promise: task, resolve: resolveOwnedReset, reject: rejectOwnedReset } = promiseWithResolvers();
    this._datasetResetPromise = task;
    const releaseTask = () => {
      if (this._datasetResetPromise === task) {
        this._datasetResetPromise = null;
      }
    };
    void task.then(releaseTask, releaseTask);
    void task.catch(() => {});

    const errors = [];
    const managerTasks = [];
    const runSynchronous = operation => {
      try {
        return operation();
      } catch (error) {
        errors.push(error);
        return undefined;
      }
    };

    try {
      if (this._modeToggleContainer !== null) {
        if (
          typeof this._modeToggleContainer?.querySelectorAll !== 'function'
        ) {
          errors.push(
            new ContractError('analysis-accordion-query',
              'Analysis accordion must implement querySelectorAll()'
            )
          );
        } else {
          const items = this._modeToggleContainer.querySelectorAll(
            '.analysis-mode'
          );
          if (
            items === null ||
            typeof items[Symbol.iterator] !== 'function'
          ) {
            errors.push(
              new ContractError('analysis-accordion-rows',
                'Analysis accordion query must return an iterable'
              )
            );
          } else {
            for (const item of items) {
              runSynchronous(() => setModeItemOpen(item, false));
            }
          }
        }
      }

      if (windowManager !== null && windowManager !== undefined) {
        const closeTask = runSynchronous(() => windowManager.closeAll());
        if (closeTask && typeof closeTask.then === 'function') {
          managerTasks.push(closeTask);
        }
      }
      // What a renderer drew is of the dataset that is leaving: its row,
      // closed above, is mounted again when it next opens.
      for (const [rowId, entry] of this._rowRenderers) {
        runSynchronous(() => this._unmountRow(rowId, entry));
      }
      // Window and expanded-view sizes belong to the dataset they were given on.
      runSynchronous(() => analysisViewSizes.clear());
      if (uiManager !== null && uiManager !== undefined) {
        runSynchronous(() => uiManager.clearActiveMode());
        const resetTask = runSynchronous(() => uiManager.reset());
        if (resetTask && typeof resetTask.then === 'function') {
          managerTasks.push(resetTask);
        }
      }
    } catch (error) {
      errors.push(error);
    }

    if (errors.length > 0) {
      const setupError = combineErrors(errors, 'Dataset reload analysis reset failed.');
      void Promise.allSettled(managerTasks).then(() => {
        rejectOwnedReset(setupError);
      });
      // Preserve the existing synchronous setup-failure surface while the
      // already-published owner remains available to a reentrant destroy().
      throw setupError;
    }

    const lifecycleTask = Promise.resolve().then(async () => {
      const lifecycleErrors = [];
      const managerOutcomes = await Promise.allSettled(managerTasks);
      lifecycleErrors.push(
        ...managerOutcomes
          .filter(outcome => outcome.status === 'rejected')
          .map(outcome => outcome.reason)
      );

      try {
        await dataLayer.resetForDatasetReload();
      } catch (error) {
        lifecycleErrors.push(error);
      }

      this._analysisMode = null;
      this._multiVariableAnalysis = null;
      for (const show of this._rowCounts.values()) show();

      try {
        await this.onPagesChanged();
      } catch (error) {
        lifecycleErrors.push(error);
      }

      const exactErrors = [...new Set(lifecycleErrors)];
      if (exactErrors.length === 1) throw exactErrors[0];
      if (exactErrors.length > 1) {
        throw new AggregateError(
          exactErrors,
          'Dataset reload analysis reset failed'
        );
      }

      this._datasetReloadResetCount += 1;
      this._lastDatasetReloadReset = {
        at: Date.now(),
        reason,
      };
    });
    void lifecycleTask.then(resolveOwnedReset, rejectOwnedReset);
    return task;
  }

  /**
   * The genes, their values or the matrix's log1p changed (a data-mapping
   * change of the open dataset). What the analyses computed is of the
   * earlier ones: it goes, with every cache, as for a new dataset
   * (`resetForDatasetReload`). What a person set stays: each analysis of the
   * panel and each window stands where it stood, with its settings and no
   * result, and the open row is open, so a run on the new values is one
   * press away.
   *
   * @returns {Promise<void>}
   */
  async resetForGeneListChange() {
    const windowManager = this._analysisWindowManager;
    const withoutResult = analysis => ({ ...analysis, result: null });
    const open = this.getOpenMode();
    let docked;
    let windows;
    let places;
    let sizes;
    try {
      docked = this.exportSessionState();
      windows = windowManager.exportSessionWindows();
      places = windowManager.exportWindowPlaces();
      sizes = windowManager.exportViewSizes();
    } finally {
      await this.resetForDatasetReload({ reason: 'var-axis' });
    }
    windowManager.importViewSizes(sizes);
    await this.importSessionState({
      modes: Object.fromEntries(Object.entries(docked.modes).map(([mode, analysis]) => [mode, withoutResult(analysis)])),
    });
    if (open !== null) this.openMode(open);
    for (const [index, window] of windows.entries()) {
      await windowManager.createFromSessionDescriptor(withoutResult(window), places[index]);
    }
  }

  /**
   * The panel's analysis of a mode when the panel has made it, else null:
   * never makes one (a mode made is analysis state; `getPanelUI` makes one
   * for a change, `readPanelUI` for a read).
   * @param {string} modeId - Mode ID (simple, detailed, correlation, differential, signature, genesPanel, …)
   * @returns {Object|null} UI instance or null
   */
  getUI(modeId) {
    return this._uiManager?.peekUI(modeId) ?? null;
  }

  /**
   * Get the UI manager instance
   * @returns {AnalysisUIManager|null}
   */
  getUIManager() {
    return this._uiManager;
  }

  /**
   * Color the cells by one gene of a result (a marker or a DE gene), through
   * the sidebar's gene selector, so its search box names the gene shown. A
   * gene the gene list cannot choose -- still being read, or not in it (a
   * result read from another matrix) -- is said as the selector's lookup
   * words it (`utils/gene-lookup.js`); a newer choice supersedes this one.
   *
   * @param {string} geneKey
   * @param {{onFailure?: ((why: string, error: unknown) => void)|null}} [how] - `onFailure`: says why it was not, in place
   *   of a notice, where the control pressed has a line of its own
   * @returns {Promise<object|null>} What was shown; null when it was not
   */
  async colorByGene(geneKey, { onFailure = null } = {}) {
    try {
      return await this._colorByGene(geneKey);
    } catch (error) {
      // A newer choice took its place (or it was stopped): nothing to say.
      if (isCancellation(error)) return null;
      const unavailable = error instanceof GeneUnavailableError;
      const why = unavailable ? describeUnavailableGene(error.gene, { kind: error.reason }, error.failure) : sayFailure(error);
      if (onFailure !== null) onFailure(why, error);
      else if (unavailable) this._notifications.info(why, { category: 'analysis' });
      else this._notifications.error(`Coloring by ${geneKey} failed: ${why}`, { ...failureDetails(error), category: 'analysis' });
      return null;
    }
  }

  /**
   * Open one analysis in the docked panel and hand it a preset — the "Send to"
   * path between analyses (marker genes → gene signature or dot plot). The
   * row opens the way a click opens it, scrolls into view, and the analysis
   * applies the preset through its own `applyPreset(preset)`, which validates
   * it and refuses what it cannot use.
   *
   * @param {string} modeId - A registered analysis id.
   * @param {Object} preset - Analysis-specific values; see each analysis's `applyPreset`.
   * @returns {Promise<void>}
   */
  async openAnalysis(modeId, preset) {
    const uiManager = this._uiManager;
    if (!uiManager) throw Object.assign(new Error('The analysis panel is not initialized'), { code: 'analysis-panel-not-initialized' });
    if (uiManager.getTypeInfo(modeId) === null) {
      throw Object.assign(new Error(`Unknown analysis "${modeId}"`), { code: 'analysis-unknown' });
    }
    if (preset === null || typeof preset !== 'object' || Array.isArray(preset)) {
      throw new ContractError('analysis-preset-object', `The preset for analysis "${modeId}" must be an object`);
    }
    if (this._getOpenMode() !== modeId) this._setAnalysisMode(modeId);
    const ui = uiManager.getUI(modeId);
    if (typeof ui?.applyPreset !== 'function') {
      throw Object.assign(new Error(`Analysis "${modeId}" does not accept presets`), { code: 'analysis-no-presets' });
    }
    const before = ui.getOptions();
    await ui.applyPreset(preset);
    // One person's click ("Score as signature", "Dot plot"): one step that
    // opens the analysis with the options it was sent
    // (`analysis.<name>.set` with `show`): the whole record where the preset
    // sets every option, those it set and what followed them where it left
    // the rest; the step is named by those it changed. Pages a
    // preset names are their own step. A redraw that failed is said by its
    // own toast, and the options were set: the steps are recorded still.
    await ui.whenSettled().catch(() => {});
    if (preset.selectedPages !== undefined) this.recordAnalysisChange(ui, 'pages', { pageIds: [...ui.getSelectedPages()] });
    const options = ui.getOptions();
    const changed = Object.keys(options).filter(key => JSON.stringify(before[key]) !== JSON.stringify(options[key]));
    const sent = preset.set === undefined ? Object.keys(options) : Object.keys(options).filter(key => changed.includes(key) || Object.hasOwn(preset.set, key));
    this.recordAnalysisChange(ui, 'set', { options: Object.fromEntries(sent.map(key => [key, options[key]])), show: true, changed });
    this._keepHeaderInView(modeId);
  }

  // ===========================================================================
  // Session state (docked analysis panel)
  // ===========================================================================

  /**
   * The id of the row that is open (an analysis's mode, or a row a renderer
   * draws), or null when every row is closed.
   * @returns {string|null}
   * @private
   */
  _getOpenMode() {
    if (!this._modeToggleContainer) return null;
    for (const item of this._modeToggleContainer.querySelectorAll('.analysis-mode')) {
      if (isModeItemOpen(item)) return item.dataset.mode;
    }
    return null;
  }

  /**
   * The docked analysis panel for a session: for every mode something was
   * chosen or computed in, its settings (`ui.exportSettings()`) and result
   * (`ui.exportResult()`: null, or `{kind, version, payload}` of JSON values
   * and typed arrays; see shared/analysis-result-session.js). A mode never
   * opened, or as it opened (`AnalysisUIManager.isUntouched`), is left out: looking
   * at a row changes nothing of the analyses. Which row is open is how the
   * page is arranged (`getOpenMode`; the `layout` state domain).
   *
   * @returns {{modes: Object<string, {settings: Object, result: null|Object}>}}
   */
  exportSessionState() {
    const uiManager = this._uiManager;
    if (!uiManager) throw Object.assign(new Error('The analysis panel is not initialized'), { code: 'analysis-panel-not-initialized' });
    const modes = {};
    for (const { id } of uiManager.getAllTypes()) {
      if (!uiManager.isInitialized(id) || uiManager.isUntouched(id)) continue;
      const ui = uiManager.getUI(id);
      setOwnDataProperty(modes, id, { settings: ui.exportSettings(), result: ui.exportResult() });
    }
    return { modes };
  }

  /**
   * Restore `exportSessionState()` output: for each mode apply its
   * settings and then its result (or the record of a result a shared
   * session left out); the row open stays open. The value is checked whole
   * before anything changes; a mode's own settings and result are checked by
   * its UI, and the first refusal is thrown.
   *
   * @param {{modes: Object<string, {settings: Object, result: null|Object}>}} state
   * @returns {Promise<void>}
   */
  async importSessionState(state) {
    const uiManager = this._uiManager;
    if (!uiManager) throw Object.assign(new Error('The analysis panel is not initialized'), { code: 'analysis-panel-not-initialized' });
    const isRecord = value => (
      value !== null && typeof value === 'object' && !Array.isArray(value) &&
      (Object.getPrototypeOf(value) === Object.prototype || Object.getPrototypeOf(value) === null)
    );
    const exactKeys = (value, keys) => (
      isRecord(value) && Object.keys(value).sort().join('\u0000') === [...keys].sort().join('\u0000')
    );
    if (!exactKeys(state, ['modes'])) {
      throw new ContractError('analysis-session-keys', 'Analysis session state must hold exactly modes');
    }
    if (!isRecord(state.modes)) {
      throw new ContractError('analysis-session-modes', 'Analysis session modes must be an object');
    }
    for (const [modeId, mode] of Object.entries(state.modes)) {
      if (uiManager.getTypeInfo(modeId) === null) {
        throw Object.assign(new Error(`Analysis session names an unknown mode "${modeId}"`), { code: 'analysis-session-mode-unknown' });
      }
      if (!exactKeys(mode, ['settings', 'result'])) {
        throw new ContractError('analysis-session-mode-keys', `Analysis session mode "${modeId}" must hold exactly settings and result`);
      }
      if (!isRecord(mode.settings)) {
        throw new ContractError('analysis-session-mode-settings', `Analysis session mode "${modeId}" settings must be an object`);
      }
      if (mode.result !== null && !isRecord(mode.result)) {
        throw new ContractError('analysis-session-mode-result', `Analysis session mode "${modeId}" result must be null or an object`);
      }
    }

    // A mode the restored state leaves out is as it opened: one something was
    // chosen or computed in since is put back so.
    for (const { id } of uiManager.getAllTypes()) {
      if (!uiManager.isInitialized(id) || Object.hasOwn(state.modes, id) || uiManager.isUntouched(id)) continue;
      await uiManager.resetMode(id);
    }
    for (const [modeId, mode] of Object.entries(state.modes)) {
      const ui = uiManager.getUI(modeId);
      ui.importSettings(structuredClone(mode.settings));
      // The settings it opens with here were chosen where the state was made: what it had opened with there is not known.
      if (mode.result === null && ui.isAsOpened()) ui.markOpened(null);
      // A result a shared session left out: its settings, no result (`importLeftOutResult`).
      if (isLeftOutResult(mode.result)) await ui.importLeftOutResult(mode.result);
      else await ui.importResult(mode.result);
    }
    // The one shown may compare the pages chosen in another put back after it.
    uiManager.followPages();
  }
}

/**
 * Create a new ComparisonModule instance
 */
export function createComparisonModule(options) {
  const module = new ComparisonModule(options);
  module.init();
  return module;
}

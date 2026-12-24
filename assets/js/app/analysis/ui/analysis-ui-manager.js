/**
 * AnalysisUIManager - Unified manager for all analysis UIs
 *
 * Responsibilities:
 * - Container creation and management for all analysis types
 * - Lazy instantiation of UIs on first access
 * - Mode switching with consistent API
 * - The pages the analyses share, and telling each what became of the pages
 * - Unified lifecycle management
 *
 * Benefits:
 * - DRY: No more repetitive container/init code in ComparisonModule
 * - Consistent: All UIs use same interface
 * - Flexible: Easy to add/remove analysis types
 * - Maintainable: Single place for UI management logic
 *
 * @example
 * const manager = createAnalysisUIManager({
 *   container: accordionContent,
 *   dataLayer,
 *   comparisonModule: this
 * });
 *
 * manager.register({
 *   id: 'quick',
 *   name: 'Quick Insights',
 *   factory: createQuickInsights,
 *   // ...
 * });
 *
 * manager.initContainers();
 * manager.switchToMode('quick');
 */

import { analysisModeNamed, analysisModeOfId } from '../options/analysis-modes.js';
import { openedOptions } from '../options/opened-settings.js';
import { ContractError, throwCombined } from '../../../utils/errors.js';
import { appendRejectedOutcomes, createOwnedOperation } from './lifecycle-operations.js';

function destroyUI(ui) {
  if (typeof ui?.destroy !== 'function') return Promise.resolve();
  try {
    return Promise.resolve(ui.destroy());
  } catch (error) {
    return Promise.reject(error);
  }
}

/**
 * Take a mode's analysis off the panel and hand it back for its destruction: from here the mode is unmade, so what is
 * captured, listed or copied while the analysis is still being destroyed holds nothing of it. Its container stays.
 * @param {{ui: Object|null, initialized: boolean}} entry
 * @returns {Object|null}
 */
function takeUI(entry) {
  const { ui } = entry;
  entry.ui = null;
  entry.initialized = false;
  return ui;
}

/** Run `change`, by which `ui` follows the data or the panel (`BaseAnalysisUI.followData`). */
function followData(ui, change) {
  if (typeof ui.followData === 'function') ui.followData(change);
  else change();
}

/** The analysis whose pages the panel's others compare until pages are chosen in them. */
const SHARES_PAGES = analysisModeNamed('detailed').id;

/**
 * AnalysisUIManager class
 */
export class AnalysisUIManager {
  /**
   * @param {Object} options
   * @param {Object} [options.containerMap] - Map of mode ID to pre-created container elements
   * @param {Object} options.dataLayer - Enhanced data layer instance
   * @param {Object} options.comparisonModule - Reference to ComparisonModule
   */
  constructor(options) {
    this.dataLayer = options.dataLayer;
    this.comparisonModule = options.comparisonModule;
    this._containerMap = options.containerMap || null;

    if (!this._containerMap) {
      throw Object.assign(new Error('[AnalysisUIManager] containerMap is required'), { code: 'analysis-manager-containers' });
    }

    // Registry of all analysis types (id -> config)
    this._registry = new Map();

    // Active UI instances: id -> { config, container, ui, initialized, opened }
    this._uis = new Map();

    // Current active mode
    this._activeMode = null;

    // The pages there are, as the analyses were last offered them (`followPages`).
    this._offeredPages = null;

    // Lifecycle ownership. Reset is reusable after settlement; destroy is
    // terminal and keeps its exact task for referential idempotency.
    this._unregisterTasks = new Map();
    this._resetPromise = null;
    this._destroyPromise = null;
    this._destroyRequested = false;
  }

  // ===========================================================================
  // Registration
  // ===========================================================================

  /**
   * Register an analysis type
   * @param {Object} config - Analysis type configuration
   * @param {string} config.id - Unique identifier (used as mode key)
   * @param {string} config.name - Display name
   * @param {Function} config.factory - Factory function to create UI instance
   */
  register(config) {
    if (this._destroyRequested === true) {
      throw Object.assign(new Error('Cannot register an analysis UI after manager destruction'), { code: 'analysis-manager-destroyed' });
    }
    if (this._unregisterTasks?.has(config.id)) {
      throw Object.assign(new Error(
        `Cannot register analysis UI "${config.id}" while it is unregistering`
      ), { code: 'analysis-manager-unregistering' });
    }
    this._registry.set(config.id, {
      id: config.id,
      name: config.name,
      factory: config.factory
    });
  }

  /**
   * Unregister an analysis type
   * @param {string} id - Analysis type ID
   */
  unregister(id) {
    if (this._destroyPromise !== null && this._destroyPromise !== undefined) {
      return this._destroyPromise;
    }
    this._unregisterTasks ??= new Map();
    const existingTask = this._unregisterTasks.get(id);
    if (existingTask !== undefined) return existingTask;
    const resetPrerequisite = this._resetPromise ?? null;
    let taken = null;

    const task = createOwnedOperation(
      ownedTask => {
        this._unregisterTasks.set(id, ownedTask);
        const entry = this._uis.get(id);
        if (entry !== undefined) taken = takeUI(entry);
        if (this._activeMode === id) this._activeMode = null;
      },
      async () => {
        const errors = [];
        if (resetPrerequisite !== null) {
          const resetOutcome = await Promise.allSettled([resetPrerequisite]);
          appendRejectedOutcomes(errors, resetOutcome);
        }

        const destroyOutcomes = await Promise.allSettled([destroyUI(taken)]);
        appendRejectedOutcomes(errors, destroyOutcomes);

        const entry = this._uis.get(id);
        if (entry?.container) {
          try {
            entry.container.remove();
          } catch (error) {
            errors.push(error);
          }
        }
        this._uis.delete(id);
        this._registry.delete(id);
        throwCombined(
          errors,
          `Analysis UI "${id}" unregistration failed`
        );
      }
    );
    const releaseTask = () => {
      if (this._unregisterTasks.get(id) === task) {
        this._unregisterTasks.delete(id);
      }
    };
    void task.then(releaseTask, releaseTask);
    return task;
  }

  // ===========================================================================
  // Container Management
  // ===========================================================================

  /**
   * Initialize containers for all registered types
   * Call this once after all registrations are complete
   * If containerMap was provided, uses those containers instead of creating new ones
   */
  initContainers() {
    if (this._destroyRequested === true) {
      throw Object.assign(new Error(
        'Cannot initialize analysis containers after manager destruction'
      ), { code: 'analysis-manager-destroyed' });
    }
    if (this._resetPromise !== null && this._resetPromise !== undefined) {
      throw Object.assign(new Error(
        'Cannot initialize analysis containers while the manager is resetting'
      ), { code: 'analysis-manager-resetting' });
    }
    for (const [id, config] of this._registry) {
      let container;

      // Use pre-created container from map if available
      if (Object.hasOwn(this._containerMap, id)) {
        container = this._containerMap[id];
        if (
          container === null ||
          (typeof container !== 'object' && typeof container !== 'function') ||
          container.classList === null ||
          typeof container.classList !== 'object' ||
          typeof container.classList.add !== 'function' ||
          typeof container.setAttribute !== 'function'
        ) {
          throw new ContractError('analysis-manager-container-element',
            `Analysis container "${id}" must expose a usable classList and setAttribute`
          );
        }
        // The host markup owns the container id when it has one, because that
        // id is the target of the accordion header's `aria-controls`.
        // Overwriting it would leave every header pointing at an element that
        // does not exist.
        if (typeof container.id !== 'string' || container.id.length === 0) {
          container.id = `${id}-analysis-container`;
        }
        container.classList.add(`${id}-analysis-panel`, 'analysis-panel');
        // Analysis panels are built lazily, so the `id`-bearing controls they
        // contain appear and disappear with the accordion the user happens to
        // have open. The control inventory (`state-serializer/ui-controls.js`)
        // requires an exact, stable set of ids, so a state captured with one
        // analysis panel open could not be restored with another open.
        // Analysis settings are the `analysis` state domain's instead, which
        // is why the floating copies already carry this attribute.
        container.setAttribute('data-state-serializer-skip', 'true');
      } else {
        console.warn(`[AnalysisUIManager] No container available for mode: ${id}`);
        continue;
      }

      this._uis.set(id, {
        config,
        container,
        ui: null,
        initialized: false,
        // What it opens with when made again, where it is put back as it had opened (`resetMode`); null: as it opens here.
        opened: null,
        // What of its options form is open while its panel is not made (`exportFolds`); null: as a form opens, folded.
        folds: null
      });
    }
  }

  // ===========================================================================
  // Mode Switching
  // ===========================================================================

  /**
   * Switch to a specific analysis mode
   * @param {string} modeId - Mode ID to switch to
   * @returns {boolean} True if switch was successful
   */
  switchToMode(modeId) {
    // Skip if already active
    if (modeId === this._activeMode) {
      this._showPages(this._uis.get(modeId)?.ui);
      return true;
    }

    // Validate mode exists
    const entry = this._uis.get(modeId);
    if (!entry) {
      console.warn(`[AnalysisUIManager] Unknown mode: ${modeId}`);
      return false;
    }

    // Lazy initialize if needed
    if (!entry.initialized) {
      this._initializeUI(modeId, entry);
    }

    this._showPages(entry.ui);
    // Changes it recorded while another mode was shown.
    if (typeof entry.ui?.onShown === 'function') followData(entry.ui, () => entry.ui.onShown());

    this._activeMode = modeId;
    return true;
  }

  /**
   * Check if a mode is currently active
   * @param {string} modeId - Mode ID
   * @returns {boolean}
   */
  isActive(modeId) {
    return this._activeMode === modeId;
  }

  /**
   * Clear active mode (when accordion closes)
   */
  clearActiveMode() {
    this._activeMode = null;
  }

  // ===========================================================================
  // Pages
  // ===========================================================================

  /** Draw the shown mode of the pages there are now. @private */
  _showPages(ui) {
    if (typeof ui?.showPages === 'function') followData(ui, () => ui.showPages());
  }

  /**
   * The pages an analysis of the panel compares while none are chosen in it:
   * those chosen in Detailed, or null while none are chosen there either.
   * Asked each time, kept nowhere: Detailed's settings hold them.
   * @returns {string[]|null}
   */
  sharedPages() {
    return this.peekUI(SHARES_PAGES)?.chosenPages() ?? null;
  }

  /**
   * The pages, or the cells they hold, are others: every built analysis lets
   * go of a chosen page that can be compared no more
   * (`BaseAnalysisUI.followPages`), the shown one is drawn again where it
   * now compares other pages, and the others' options that name a page are
   * offered the pages there are now. So what an analysis holds changes with
   * the change that moved it, inside that change's step, never when its row
   * is next opened; and a history step and a session name no page that is gone.
   * @param {{draw?: boolean}} [how] - `draw`: false where the shown one is drawn again whatever it compares
   */
  followPages({ draw = true } = {}) {
    const pages = this.dataLayer.getPages();
    const offered = JSON.stringify(pages.map(page => [page.id, page.name, this.dataLayer.getCellCountForPageId(page.id) > 0]));
    const others = offered !== this._offeredPages;
    this._offeredPages = offered;
    for (const [id, { ui }] of this._uis) {
      if (ui === null || ui === undefined) continue;
      const shown = id === this._activeMode;
      followData(ui, () => {
        ui.followPages?.({ shown: shown && draw });
        if (others && !shown) ui.onPagesOffered?.();
      });
    }
  }

  /** The pages changed (one made, gone, renamed, recolored, shown): the shown analysis is drawn again of those there are. */
  onPagesChanged() {
    this.followPages({ draw: false });
    this._showPages(this._uis.get(this._activeMode)?.ui);
  }

  /**
   * Notify highlight changed (cells added/removed). Every built UI follows
   * the pages. The active UI brings itself up to date now; every other built
   * one records the change (`noteHiddenChange`) and catches up when it is
   * shown, so a result it shows is marked stale and its groups are read again.
   */
  onHighlightChanged() {
    this.followPages();
    this._notifyInputChange('highlight', ui => ui.onHighlightChanged?.());
  }

  /** Notify that the shown cells changed (a filter), as `onHighlightChanged`. */
  onCellVisibilityChanged() {
    this._notifyInputChange('cell-visibility', ui => ui.onCellVisibilityChanged?.());
  }

  /**
   * The gene list was read after the first view: every built UI lists the
   * genes it showed loading (`BaseAnalysisUI.onGenesListed`).
   */
  onGenesListed() {
    for (const { ui } of this._uis.values()) {
      if (ui !== null && ui !== undefined) followData(ui, () => ui.onGenesListed());
    }
  }

  /** Something was renamed: every built UI calls it so (`BaseAnalysisUI.followRenames`). */
  followRenames() {
    for (const entry of this._uis.values()) entry.ui?.followRenames();
  }

  /** A field's colors changed: every built UI draws its result in those of now (`BaseAnalysisUI.onColorsChanged`). */
  onColorsChanged() {
    for (const { ui } of this._uis.values()) if (ui !== null && ui !== undefined) followData(ui, () => ui.onColorsChanged());
  }

  /** The fields changed: every built UI offers the fields there are now (`BaseAnalysisUI.onFieldsChanged`). */
  onFieldsChanged() {
    for (const { ui } of this._uis.values()) {
      if (ui !== null && ui !== undefined) followData(ui, () => ui.onFieldsChanged());
    }
  }

  /** @private */
  _notifyInputChange(kind, notifyActive) {
    for (const [id, entry] of this._uis) {
      if (entry.ui === null || entry.ui === undefined) continue;
      followData(entry.ui, () => {
        if (id === this._activeMode) notifyActive(entry.ui);
        else entry.ui.noteHiddenChange?.(kind);
      });
    }
  }

  /**
   * Notify active UI that visibility changed (accordion opened/closed)
   * @param {boolean} isVisible
   */
  onVisibilityChanged(isVisible) {
    const ui = this._uis.get(this._activeMode)?.ui;
    if (typeof ui?.onVisibilityChanged === 'function') followData(ui, () => ui.onVisibilityChanged(isVisible));
  }

  // ===========================================================================
  // UI Access
  // ===========================================================================

  /**
   * Get UI instance for a mode (initializes if needed)
   * @param {string} modeId - Mode ID
   * @returns {Object|null} UI instance or null
   */
  getUI(modeId) {
    const entry = this._uis.get(modeId);
    if (!entry) return null;

    // Initialize if needed
    if (!entry.initialized) {
      this._initializeUI(modeId, entry);
    }

    return entry.ui;
  }

  /**
   * A mode's UI when it is made, else null: never makes it. What reads use,
   * so reading a mode leaves the panel's analyses (state) as they were.
   * @param {string} modeId - Mode ID
   * @returns {Object|null}
   */
  peekUI(modeId) {
    const entry = this._uis.get(modeId);
    return entry?.initialized ? entry.ui : null;
  }

  /** The analyses made in the panel. */
  madeUIs() {
    return [...this._uis.values()].filter(({ initialized }) => initialized).map(({ ui }) => ui);
  }

  /**
   * Check if a UI is initialized
   * @param {string} modeId - Mode ID
   * @returns {boolean}
   */
  isInitialized(modeId) {
    return this._uis.get(modeId)?.initialized || false;
  }

  // ===========================================================================
  // Type Information
  // ===========================================================================

  /**
   * Get analysis type metadata
   * @param {string} modeId - Mode ID
   * @returns {Object|null} Type configuration
   */
  getTypeInfo(modeId) {
    return this._registry.get(modeId) || null;
  }

  /**
   * Get all registered types
   * @returns {Object[]} Array of type configurations
   */
  getAllTypes() {
    return Array.from(this._registry.values());
  }

  // ===========================================================================
  // Private Methods
  // ===========================================================================

  /**
   * Initialize a UI instance
   * @private
   * @param {string} id - Mode ID
   * @param {Object} entry - UI entry from _uis map
   */
  _initializeUI(id, entry) {
    if (this._destroyRequested === true) {
      throw Object.assign(new Error(
        `Cannot initialize analysis UI "${id}" after manager destruction`
      ), { code: 'analysis-manager-destroyed' });
    }
    if (this._resetPromise !== null && this._resetPromise !== undefined) {
      throw Object.assign(new Error(
        `Cannot initialize analysis UI "${id}" while the manager is resetting`
      ), { code: 'analysis-manager-resetting' });
    }
    const config = entry.config;

    // Build options object
    const options = {
      comparisonModule: this.comparisonModule,
      dataLayer: this.dataLayer,
      multiVariableAnalysis: this.comparisonModule.multiVariableAnalysis,
      container: entry.container,
      sharedPages: () => this.sharedPages()
    };

    const ui = config.factory(options);
    if (
      ui === null ||
      typeof ui !== 'object' ||
      ui._container !== entry.container
    ) {
      throw new ContractError('analysis-factory-ui',
        `Analysis factory "${id}" must return a fully initialized UI in the supplied container`
      );
    }

    entry.ui = ui;
    entry.initialized = true;
    ui.markOpened?.();
    if (entry.folds !== null) ui.setFolds?.(entry.folds);
    if (entry.opened === null) return;
    try {
      this.openAs(id, entry.opened);
    } catch (error) {
      // Names of another state (a field deleted there, a page not made yet): it opens as it opens here.
      if (!(error instanceof RangeError || error instanceof TypeError)) throw error;
      entry.opened = null;
    }
  }

  // ===========================================================================
  // Lifecycle
  // ===========================================================================

  /**
   * Destroy all UIs and cleanup
   * @returns {Promise<void>}
   */
  destroy() {
    if (this._destroyPromise !== null && this._destroyPromise !== undefined) {
      return this._destroyPromise;
    }
    this._destroyRequested = true;
    this._unregisterTasks ??= new Map();
    const prerequisiteTasks = [
      ...(this._resetPromise ? [this._resetPromise] : []),
      ...this._unregisterTasks.values()
    ];
    let taken = [];

    return createOwnedOperation(
      ownedTask => {
        this._destroyPromise = ownedTask;
        taken = [...this._uis.values()].map(takeUI);
        this._activeMode = null;
      },
      async () => {
        const errors = [];
        if (prerequisiteTasks.length > 0) {
          const prerequisiteOutcomes =
            await Promise.allSettled(prerequisiteTasks);
          appendRejectedOutcomes(errors, prerequisiteOutcomes);
        }

        const destroyOutcomes = await Promise.allSettled(taken.map(destroyUI));
        appendRejectedOutcomes(errors, destroyOutcomes);

        for (const entry of this._uis.values()) {
          if (entry.container?.parentNode) {
            try {
              entry.container.remove();
            } catch (error) {
              errors.push(error);
            }
          }
        }
        this._uis.clear();
        this._registry.clear();
        throwCombined(
          errors,
          'Analysis UI manager destruction failed'
        );
      }
    );
  }

  /**
   * Whether nothing was chosen in a mode since it opened
   * (`BaseAnalysisUI.isAsOpened`); a mode never made is so.
   * @param {string} modeId - Mode ID
   * @returns {boolean}
   */
  isAsOpened(modeId) {
    return this.peekUI(modeId)?.isAsOpened() ?? true;
  }

  /**
   * Whether nothing was chosen in a mode since it opened and it shows no
   * result: the state then holds nothing of it (`exportSessionState`).
   * @param {string} modeId - Mode ID
   * @returns {boolean}
   */
  isUntouched(modeId) {
    const ui = this.peekUI(modeId);
    return ui === null || (ui.isAsOpened() && ui.exportResult() === null);
  }

  /**
   * What of each mode's options form is open, by mode (`options/form-folds.js`);
   * a mode whose form is folded, as every form opens, is left out. The
   * `layout` state domain holds it: neither making a mode's panel again
   * (`resetMode`) nor a restored setting folds the form a person works in.
   * @returns {Record<string, import('../options/form-folds.js').FormFolds>}
   */
  exportFolds() {
    /** @type {Record<string, import('../options/form-folds.js').FormFolds>} */
    const folds = {};
    for (const [id, entry] of this._uis) {
      const held = entry.initialized ? entry.ui.getFolds?.() ?? null : entry.folds;
      if (held !== null) folds[id] = held;
    }
    return folds;
  }

  /**
   * Open and fold every mode's options form as `exportFolds` gave them; a
   * mode it leaves out is folded, and one this version no longer has is
   * passed over. A panel not made yet takes them when it is made.
   * @param {Record<string, import('../options/form-folds.js').FormFolds>} folds
   */
  applyFolds(folds) {
    for (const [id, entry] of this._uis) {
      entry.folds = folds[id] ?? null;
      if (entry.initialized) entry.ui.setFolds?.(entry.folds);
    }
  }

  /**
   * Set a mode nobody chose anything in to what it had opened with where a
   * step was recorded, or before a step undone (`options/opened-settings.js`):
   * it is as it opened after it too. A setting the dataset does not offer is
   * refused, as a person's choice of it is, and changes nothing.
   *
   * @param {string} modeId
   * @param {Record<string, unknown>} options - Pages by their ids
   */
  openAs(modeId, options) {
    const ui = this.getUI(modeId);
    ui.setOptions(options);
    ui.markOpened();
  }

  /**
   * Put a mode back as it had opened: what a restored state in which nothing
   * was chosen in it holds (`ComparisonModule.importSessionState`). Its panel
   * is unmade (`releaseMode`), and the open one's is made again in its place;
   * made again, it opens with what it had opened with (`_initializeUI`), so
   * an undone Run leaves the form a person pressed it in.
   *
   * @param {string} modeId
   * @returns {Promise<void>}
   */
  async resetMode(modeId) {
    const entry = this._uis.get(modeId);
    const [mode, settings] = [analysisModeOfId(modeId), entry?.ui?.openedWith?.() ?? null];
    if (mode !== undefined && settings !== null) entry.opened = openedOptions(mode, settings);
    const open = this._activeMode === modeId;
    if (open) this._activeMode = null;
    const released = this.releaseMode(modeId);
    if (open) {
      this.switchToMode(modeId);
      this.onVisibilityChanged(true);
    }
    await released;
  }

  /**
   * Unmake one mode's panel (it is made again, with its opening settings,
   * when it is next opened). The open mode is not released.
   *
   * @param {string} modeId
   * @returns {Promise<void>}
   */
  async releaseMode(modeId) {
    const entry = this._uis.get(modeId);
    if (entry === undefined || entry.initialized !== true) return;
    if (this._activeMode === modeId) {
      throw Object.assign(new Error(`The open analysis "${modeId}" cannot be released`), { code: 'analysis-not-releasable' });
    }
    entry.folds = entry.ui.getFolds?.() ?? null;
    await destroyUI(takeUI(entry));
  }

  /**
   * Reset to initial state (destroys UIs but keeps registry)
   * @returns {Promise<void>}
   */
  reset() {
    if (this._destroyPromise !== null && this._destroyPromise !== undefined) {
      return this._destroyPromise;
    }
    if (this._resetPromise !== null && this._resetPromise !== undefined) {
      return this._resetPromise;
    }
    this._unregisterTasks ??= new Map();
    const prerequisiteTasks = [...this._unregisterTasks.values()];
    let taken = [];
    const task = createOwnedOperation(
      ownedTask => {
        this._resetPromise = ownedTask;
        taken = [...this._uis.values()].map(takeUI);
        this._activeMode = null;
      },
      async () => {
        const errors = [];
        if (prerequisiteTasks.length > 0) {
          const prerequisiteOutcomes =
            await Promise.allSettled(prerequisiteTasks);
          appendRejectedOutcomes(errors, prerequisiteOutcomes);
        }

        const destroyOutcomes = await Promise.allSettled(taken.map(destroyUI));
        appendRejectedOutcomes(errors, destroyOutcomes);
        for (const entry of this._uis.values()) {
          entry.opened = null;
          entry.folds = null;
        }
        throwCombined(errors, 'Analysis UI manager reset failed');
      }
    );
    const releaseTask = () => {
      if (this._resetPromise === task) {
        this._resetPromise = null;
      }
    };
    void task.then(releaseTask, releaseTask);
    return task;
  }
}

/**
 * Factory function to create AnalysisUIManager
 * @param {Object} options - Manager options
 * @returns {AnalysisUIManager}
 */
export function createAnalysisUIManager(options) {
  return new AnalysisUIManager(options);
}

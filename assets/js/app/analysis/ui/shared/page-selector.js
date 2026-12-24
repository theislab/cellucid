/**
 * PageSelectorComponent - Shared Page Selection Component
 *
 * Provides a reusable multi-select page tabs component with:
 * - Visual page tabs matching highlight module styling
 * - Cell count display per page
 * - A color picker per highlight page
 * - Select All/Deselect All actions
 * - Optional "Dynamic" mode that follows the active highlight page
 *
 * It shows a choice and hears a person make one; the analysis that shows it
 * holds the choice (`BaseAnalysisUI` `_chosenPages`), and the highlight page
 * its color.
 *
 * Used by: DetailedAnalysisUI, CorrelationAnalysisUI, QuickInsightsUI, etc.
 *
 * @example
 * // Standard usage (Detailed/Correlation mode)
 * const pageSelector = new PageSelectorComponent({
 *   dataLayer,
 *   container: document.getElementById('page-select'),
 *   onSelectionChange: (pageIds) => console.log('Selected:', pageIds),
 *   onColorChange: (pageId, color) => console.log('Color changed:', pageId, color)
 * });
 *
 * @example
 * // With Dynamic mode support (Quick Insights)
 * const pageSelector = new PageSelectorComponent({
 *   dataLayer,
 *   container: document.getElementById('page-select'),
 *   supportsDynamicMode: true,
 *   initialDynamicMode: true,
 *   onSelectionChange: (pageIds) => console.log('Selected:', pageIds ?? 'the active page')
 * });
 *
 * // Update from external changes
 * pageSelector.refresh();
 *
 * // Cleanup
 * pageSelector.destroy();
 */

import { formatCells, formatCountOf, formatCompactCount } from '../../../../utils/format-units.js';
import { createDomId } from '../../../utils/dom-id.js';
import { createInfoTip } from '../../../ui/components/controls.js';
import { StyleManager } from '../../../../utils/style-manager.js';
import { defaultPageIds, expandPagesWithDerived } from '../../shared/page-derivation-utils.js';
import { deriveRestOfColor } from '../../shared/color-utils.js';
import { getPageColor } from '../../../utils/page-colors.js';
import { isPlainRecord } from '../../../../utils/exact-record.js';
import { PAGES } from '../../../../words/data-names.js';
import { PLACES } from '../../../../words/place-names.js';
import { createPressHold } from '../../../ui/core/press-hold.js';
import { writeText } from '../../../utils/dom-utils.js';
import { createShape } from '../../../ui/components/shape.js';
import { fitNames } from '../../../ui/components/name-list.js';
import { ContractError } from '../../../../utils/errors.js';

/** What the Dynamic chip does: its hover title and part of its accessible name. */
const DYNAMIC_MODE_DESCRIPTION = 'Follows the active highlight page.';

/** The page id the Dynamic chip stands under among the chips. */
const DYNAMIC_CHIP = 'dynamic';

/**
 * Announce a page chip's toggle state.
 *
 * Each chip is a native `<button>` toggle, so click, Enter, and Space all
 * reach the same click handler. The page's color `<input type="color">` is a
 * sibling of that button inside the chip wrapper, never nested in it: an
 * interactive control inside a button is unreachable for assistive
 * technology. The input is laid over the swatch the button draws.
 *
 * @param {HTMLButtonElement} tab
 * @param {Object} options
 * @param {Array<string|null>} options.label - Accessible name parts; empty
 *   parts are dropped.
 * @param {boolean} options.pressed - Whether the chip is currently selected.
 * @param {boolean} options.disabled - Whether the chip can be activated.
 */
function makeTabOperable(tab, { label, pressed, disabled }) {
  const name = label.filter(part => typeof part === 'string' && part.length > 0)
    .join(', ');
  if (name.length === 0) {
    throw new ContractError('page-chip-name', 'A page chip requires a non-empty accessible name');
  }
  tab.type = 'button';
  tab.setAttribute('aria-label', name);
  tab.setAttribute('aria-pressed', pressed ? 'true' : 'false');
  tab.setAttribute('aria-disabled', disabled ? 'true' : 'false');
  tab.tabIndex = disabled ? -1 : 0;
}

/**
 * PageSelectorComponent Class
 *
 * Encapsulates page selection UI logic for consistent reuse.
 */
export class PageSelectorComponent {
  /**
   * @param {Object} options
   * @param {Object} options.dataLayer - Data layer instance for page info
   * @param {HTMLElement} options.container - Container element to render into
   * @param {(pageIds: string[]|null) => void} [options.onSelectionChange] - A person's click chose other pages:
   *   theirs, or null where they chose Dynamic
   * @param {Function} [options.onColorChange] - A person chose the color of a highlight page (receives pageId, color)
   * @param {boolean} [options.showColorPicker=true] - Whether to show color picker
   * @param {boolean} [options.showCellCounts=true] - Whether to show cell counts
   * @param {boolean} [options.showSelectAll=true] - Whether to show select all button
   * @param {boolean} [options.showHeader=true] - Whether to show the header row (label + optional mode indicator)
   * @param {string[]|null} [options.initialSelection] - The pages chosen (null, with Dynamic: none are, it follows the active page)
   * @param {string} [options.emptyMessage] - Message when no pages available
   * @param {boolean} [options.includeDerivedPages=false] - Whether to show derived pages (e.g., "Rest of X")
   * @param {Function} [options.getCellCountForPageId] - Custom cell count function (pageId) => number
   * @param {boolean} [options.supportsDynamicMode=false] - Whether to show the Dynamic option
   * @param {string} [options.dynamicLabel='Dynamic'] - Label for the dynamic tab
   * @param {boolean} [options.allowMultiSelect=true] - Whether multiple pages can be selected
   */
  constructor(options) {
    this.dataLayer = options.dataLayer;
    this.container = options.container;
    this.onSelectionChange = options.onSelectionChange;
    this.onColorChange = options.onColorChange;

    // Options with defaults
    this.showColorPicker = options.showColorPicker ?? true;
    this.showCellCounts = options.showCellCounts ?? true;
    this.showSelectAll = options.showSelectAll ?? true;
    this.showHeader = options.showHeader ?? true;
    this.emptyMessage = options.emptyMessage || `Create highlight pages first in the ${PLACES.highlighting.name} section above.`;
    this.includeDerivedPages = options.includeDerivedPages ?? false;
    this.getCellCountForPageId = options.getCellCountForPageId || null;

    // Dynamic mode options
    this.supportsDynamicMode = options.supportsDynamicMode ?? false;
    this.dynamicLabel = options.dynamicLabel ?? 'Dynamic';
    this.allowMultiSelect = options.allowMultiSelect ?? true;

    // State
    this._basePages = []; // Store base pages for Select All logic
    const chosen = options.initialSelection ?? null;
    this._isDynamicMode = this.supportsDynamicMode && chosen === null;
    const pages = this._getPages();
    this._selectedPages = chosen !== null ? this._requireSelection(chosen, pages, 'Initial selected pages')
      : new Set(this._isDynamicMode ? [] : this._getSelectionCandidates(pages));

    // DOM references
    this._tabsContainer = null;
    this._selectAllButton = null;
    this._pagesById = null;
    this._chipsById = null;
    this._labelEl = null;
    this._modeIndicatorEl = null;
    this._selectAllButton = null;
    this._pagesById = null;
    this._chipsById = null;

    // Render initial state
    this.render();
  }

  /**
   * Render the complete page selector
   */
  render() {
    if (!this.container) return;

    this.container.innerHTML = '';
    this.container.className = 'control-block analysis-page-selector';

    // The chips are a group of toggle buttons, so the caption names the group
    // (`aria-labelledby`); a `<label>` can only name one control.
    let captionId = null;
    if (this.showHeader) {
      const labelRow = document.createElement('div');
      labelRow.className = 'analysis-page-selector-header';

      this._labelEl = document.createElement('span');
      this._labelEl.className = 'field-label';
      this._labelEl.id = createDomId('page-selector-caption');
      this._labelEl.textContent = PAGES;
      captionId = this._labelEl.id;
      labelRow.appendChild(this._labelEl);
      // How to pick pages (and recolor them) is told by the (i), not a line.
      const info = createInfoTip({ tip: 'compare-pages', label: 'About choosing pages' });
      labelRow.appendChild(info.button);

      if (this.supportsDynamicMode) {
        this._modeIndicatorEl = document.createElement('span');
        this._modeIndicatorEl.className = 'analysis-page-mode-indicator';
        this._updateModeIndicator();
        labelRow.appendChild(this._modeIndicatorEl);
      }

      this.container.appendChild(labelRow);
      this.container.appendChild(info.popover);
    } else {
      this._labelEl = null;
      this._modeIndicatorEl = null;
    }

    const pages = this._getPages();

    if (pages.length === 0 && !this.supportsDynamicMode) {
      this._renderEmpty();
      return;
    }

    this._tabsContainer = document.createElement('div');
    this._tabsContainer.className = 'analysis-page-tabs';
    this._tabsContainer.setAttribute('role', 'group');
    if (captionId !== null) {
      this._tabsContainer.setAttribute('aria-labelledby', captionId);
    } else {
      this._tabsContainer.setAttribute('aria-label', PAGES);
    }
    // One listener per event type serves every chip: the chips are updated in
    // place on a toggle, so nothing is re-bound per click.
    this._tabsContainer.addEventListener('click', (event) => this._handleTabsClick(event));
    this._tabsContainer.addEventListener('input', (event) => this._handleColorInput(event));
    this.container.appendChild(this._tabsContainer);

    this._renderTabs(pages);
  }

  /**
   * Render empty state when no pages available
   */
  _renderEmpty() {
    const empty = document.createElement('p');
    empty.className = 'empty-state';
    empty.textContent = this.emptyMessage;
    this.container.appendChild(empty);
  }

  /**
   * Build every chip for `pages`. Called when the page set itself changes;
   * a selection change only updates the existing chips (`_syncTabs`).
   */
  _renderTabs(pages) {
    const focused = this._tabsContainer.contains(document.activeElement)
      ? document.activeElement
      : null;
    const focusedPageId = focused?.dataset?.pageId ?? null;
    const focusWasSelectAll = focused !== null
      && focusedPageId === null
      && focused.closest('.analysis-page-actions') !== null;

    // `render()` hands this a fresh, empty container, so the chips are only
    // ever appended; a chip index replaces every later query for them.
    this._pagesById = new Map(pages.map(page => [page.id, page]));
    this._chipsById = new Map();

    if (this.supportsDynamicMode) {
      const dynamicTab = this._createDynamicTab();
      this._chipsById.set(DYNAMIC_CHIP, dynamicTab);
      this._tabsContainer.appendChild(dynamicTab);
    }
    pages.forEach((page, index) => {
      const { wrapper, tab } = this._createPageTab(page, index);
      this._chipsById.set(page.id, tab);
      this._tabsContainer.appendChild(wrapper);
    });
    fitNames(this._tabsContainer.querySelectorAll('.analysis-page-chip .chip-name'));

    this._selectAllButton = null;
    if (this.showSelectAll && pages.length > 1 && this.allowMultiSelect) {
      this._renderSelectAllButton(pages);
    }
    this._syncTabs(pages);

    if (focused === null) return;
    const replacement = focusedPageId !== null
      ? this._findChip(focusedPageId)
      : (focusWasSelectAll ? this._selectAllButton : null);
    if (replacement !== null && !replacement.hidden && replacement.tabIndex >= 0) {
      replacement.focus({ preventScroll: true });
    }
  }

  /**
   * The chip button for one page id, or null.
   * @param {string} pageId
   * @returns {HTMLButtonElement|null}
   */
  _findChip(pageId) {
    return this._chipsById?.get(pageId) ?? null;
  }

  /**
   * Bring every chip's pressed state, the dynamic chip's label and the
   * select-all button in line with the current selection, in place.
   * @param {Array<Object>} pages
   */
  _syncTabs(pages) {
    for (const [pageId, chip] of this._chipsById) {
      if (pageId === DYNAMIC_CHIP) {
        this._syncDynamicTab(chip);
        continue;
      }
      const selectable = chip.dataset.selectable === 'true';
      const pressed = selectable && !this._isDynamicMode && this._selectedPages.has(pageId);
      chip.setAttribute('aria-pressed', pressed ? 'true' : 'false');
    }
    if (this._selectAllButton !== null) {
      const candidates = this._getSelectionCandidates(pages);
      const allSelected = candidates.length > 0
        && candidates.every(id => this._selectedPages.has(id));
      this._selectAllButton.hidden = this._isDynamicMode || candidates.length === 0;
      this._selectAllButton.dataset.allSelected = allSelected ? 'true' : 'false';
      this._selectAllButton.textContent = allSelected ? 'Deselect all' : 'Select all';
    }
  }

  /**
   * Create the Dynamic tab element
   * @returns {HTMLElement}
   */
  _createDynamicTab() {
    const tab = document.createElement('button');
    tab.type = 'button';
    tab.className = 'chip insights-dynamic-tab';
    tab.dataset.pageId = DYNAMIC_CHIP;

    const icon = createShape('refresh');
    icon.classList.add('insights-dynamic-icon');
    tab.appendChild(icon);

    const nameSpan = document.createElement('span');
    nameSpan.className = 'chip-name';
    nameSpan.title = DYNAMIC_MODE_DESCRIPTION;
    tab.appendChild(nameSpan);

    if (this.showCellCounts) {
      const countSpan = document.createElement('span');
      countSpan.className = 'chip-count';
      tab.appendChild(countSpan);
    }

    return tab;
  }

  /**
   * Update the dynamic chip's name, count and announced state.
   * @param {HTMLButtonElement} tab
   */
  _syncDynamicTab(tab) {
    const nameSpan = tab.querySelector('.chip-name');
    const activePageName = this._isDynamicMode ? this._getActivePageName() : '';
    nameSpan.textContent = activePageName
      ? `${this.dynamicLabel}: ${activePageName}`
      : this.dynamicLabel;

    let dynamicCellCount = null;
    const countSpan = tab.querySelector('.chip-count');
    if (countSpan !== null) {
      const activePageId = this._isDynamicMode ? this._getActivePageId() : null;
      dynamicCellCount = activePageId ? this._getCellCount(activePageId) : null;
      countSpan.hidden = dynamicCellCount === null;
      countSpan.textContent = dynamicCellCount === null
        ? ''
        : formatCompactCount(dynamicCellCount);
    }

    makeTabOperable(tab, {
      label: [
        nameSpan.textContent,
        dynamicCellCount === null ? null : formatCells(dynamicCellCount),
        DYNAMIC_MODE_DESCRIPTION
      ],
      pressed: this._isDynamicMode,
      disabled: false
    });
  }

  /**
   * The color a page is drawn in: the highlight page's own, else its place
   * among the pages; the rest of a page, one worked out from that page's.
   * @param {Object} page
   * @param {number} index
   * @returns {string}
   */
  _resolvePageColor(page, index) {
    const derived = page?._derived || null;
    const baseId = derived?.baseId || page.id;
    const baseIndex = this._basePages.findIndex(p => p.id === baseId);
    const effectiveIndex = baseIndex >= 0 ? baseIndex : index;
    const basePage = this._basePages.find(p => p.id === baseId) || null;
    const baseColor = (typeof this.dataLayer?.getPageColor === 'function' ? this.dataLayer.getPageColor(baseId) : null)
      || basePage?.color
      || getPageColor(effectiveIndex);
    return derived?.kind === 'rest_of' ? deriveRestOfColor(baseColor) : baseColor;
  }

  /**
   * Create a single page chip: its toggle button plus, for a highlight page
   * whose color is editable, the color input laid over the swatch beside it.
   * The rest of a page takes its color from that page's.
   * @returns {{ wrapper: HTMLDivElement, tab: HTMLButtonElement }}
   */
  _createPageTab(page, index) {
    const cellCount = this._getCellCount(page.id);
    const isSelectable = cellCount > 0;
    const derived = page?._derived || null;
    const currentColor = this._resolvePageColor(page, index);

    const chip = document.createElement('div');
    chip.className = 'analysis-page-chip';
    const tab = document.createElement('button');
    chip.appendChild(tab);
    tab.className = derived ? 'chip chip-derived' : 'chip';
    tab.dataset.pageId = page.id;
    tab.dataset.selectable = isSelectable ? 'true' : 'false';
    makeTabOperable(tab, {
      label: [
        page.name,
        derived ? 'derived page' : null,
        isSelectable ? formatCells(cellCount) : 'no cells, cannot be selected'
      ],
      pressed: false,
      disabled: !isSelectable
    });
    if (!isSelectable) {
      tab.title = `${page.name} has zero cells and cannot be selected`;
    }

    const swatch = document.createElement('span');
    swatch.className = 'color-swatch';
    swatch.setAttribute('aria-hidden', 'true');
    StyleManager.setVariable(swatch, '--swatch-color', currentColor);
    tab.appendChild(swatch);

    if (this.showColorPicker && isSelectable && derived === null) {
      const colorInput = document.createElement('input');
      colorInput.type = 'color';
      colorInput.className = 'color-swatch-input';
      colorInput.dataset.pageId = page.id;
      colorInput.value = currentColor;
      colorInput.setAttribute('aria-label', `Highlight color for ${page.name}`);
      colorInput.title = `Highlight color for ${page.name}`;
      chip.appendChild(colorInput);
    }

    const nameSpan = document.createElement('span');
    nameSpan.className = 'chip-name';
    nameSpan.textContent = page.name;
    tab.appendChild(nameSpan);

    if (this.showCellCounts) {
      const countSpan = document.createElement('span');
      countSpan.className = 'chip-count';
      countSpan.textContent = formatCompactCount(cellCount);
      tab.appendChild(countSpan);
    }

    return { wrapper: chip, tab };
  }

  /**
   * Delegated click handler for the chips and the select-all button.
   * @param {MouseEvent} event
   */
  _handleTabsClick(event) {
    const target = event.target instanceof Element ? event.target : null;
    if (target === null) return;
    if (this._selectAllButton !== null && this._selectAllButton.contains(target)) {
      event.stopPropagation();
      this._handleSelectAll();
      return;
    }
    const chip = target.closest('.chip[data-page-id]');
    if (chip === null || this._findChip(chip.dataset.pageId) !== chip) return;
    const pageId = chip.dataset.pageId;
    if (pageId === DYNAMIC_CHIP) this._followActivePage();
    else if (chip.dataset.selectable === 'true') this._handlePageClick(pageId);
  }

  /**
   * Delegated color-input handler: the color is the highlight page's to take.
   * @param {Event} event
   */
  _handleColorInput(event) {
    const input = event.target;
    if (!(input instanceof HTMLInputElement) || !input.classList.contains('color-swatch-input')) {
      return;
    }
    const pageId = input.dataset.pageId;
    const newColor = input.value;
    const swatch = this._findChip(pageId)?.querySelector('.color-swatch');
    if (swatch) StyleManager.setVariable(swatch, '--swatch-color', newColor);
    if (this.onColorChange) this.onColorChange(pageId, newColor);
    else this.dataLayer?.setPageColor?.(pageId, newColor);
  }

  /**
   * A click on a page's chip: chosen, or let go; the first page chosen is
   * chosen instead of Dynamic, and the last one let go leaves Dynamic again.
   * @param {string} pageId
   */
  _handlePageClick(pageId) {
    const pages = this._getPages();
    this._requireSelectablePage(pageId, pages);
    if (this._isDynamicMode || !this.allowMultiSelect) {
      this._isDynamicMode = false;
      this._selectedPages = new Set([pageId]);
    } else if (!this._selectedPages.delete(pageId)) {
      this._selectedPages.add(pageId);
    }
    if (this.supportsDynamicMode && this._selectedPages.size === 0) this._isDynamicMode = true;
    this._syncTabs(pages);
    this._updateModeIndicator();
    this._notifySelectionChange();
  }

  /** A click on the Dynamic chip: no page is chosen, it follows the active one. */
  _followActivePage() {
    if (this._isDynamicMode) return;
    this._isDynamicMode = true;
    this._selectedPages.clear();
    this._syncTabs(this._getPages());
    this._updateModeIndicator();
    this._notifySelectionChange();
  }

  /**
   * Update the mode indicator text
   */
  _updateModeIndicator() {
    if (!this._modeIndicatorEl) return;

    if (this._isDynamicMode) {
      const activePageName = this._getActivePageName();
      this._modeIndicatorEl.textContent = activePageName ? `(${activePageName})` : '(Dynamic)';
    } else {
      const selectedCount = this._selectedPages.size;
      if (selectedCount === 0) {
        this._modeIndicatorEl.textContent = '(None)';
      } else if (selectedCount === 1) {
        const pageId = Array.from(this._selectedPages)[0];
        const pageName = this._getPageName(pageId);
        this._modeIndicatorEl.textContent = `(${pageName})`;
      } else {
        this._modeIndicatorEl.textContent = `(${formatCountOf(selectedCount, 'page')})`;
      }
    }
  }

  /**
   * Render the select all / deselect all button. Only base pages (not
   * derived) are toggled, to match expected behavior.
   */
  _renderSelectAllButton(pages) {
    if (this._getSelectionCandidates(pages).length === 0) return;
    const actionsRow = document.createElement('div');
    actionsRow.className = 'analysis-page-actions';
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'btn btn-compact';
    actionsRow.appendChild(btn);
    this._tabsContainer.appendChild(actionsRow);
    this._selectAllButton = btn;
  }

  /**
   * Select every base page, or clear the selection when all are selected.
   */
  _handleSelectAll() {
    if (this._selectAllButton.dataset.allSelected === 'true') {
      if (this.supportsDynamicMode) {
        this._followActivePage();
        return;
      }
      this._selectedPages.clear();
    } else {
      this._getSelectionCandidates(this._getPages()).forEach(id => this._selectedPages.add(id));
    }
    this._syncTabs(this._getPages());
    this._notifySelectionChange();
  }

  /** Tell what the person chose. */
  _notifySelectionChange() {
    this.onSelectionChange?.(this.getChoice());
  }

  /**
   * Get pages from data layer (optionally with derived pages)
   */
  _getPages() {
    const basePages = this.dataLayer.getPages();
    if (!Array.isArray(basePages)) {
      throw new ContractError('page-selector-pages', 'Page selector data layer must return an array of pages');
    }
    const seenPageIds = new Set();
    for (const page of basePages) {
      if (
        !isPlainRecord(page) ||
        typeof page.id !== 'string' ||
        page.id.length === 0 ||
        typeof page.name !== 'string' ||
        page.name.length === 0
      ) {
        throw new ContractError('page-selector-page',
          'Page selector pages require non-empty string id and name fields'
        );
      }
      if (seenPageIds.has(page.id)) {
        throw new ContractError('page-selector-page-id-twice', `Page selector page ID "${page.id}" is duplicated`);
      }
      seenPageIds.add(page.id);
    }
    this._basePages = basePages;

    if (this.includeDerivedPages) {
      return expandPagesWithDerived(basePages, { includeRestOf: true });
    }
    return basePages;
  }

  /**
   * Get cell count for a page
   */
  _getCellCount(pageId) {
    let cellCount;
    if (typeof this.getCellCountForPageId === 'function') {
      cellCount = this.getCellCountForPageId(pageId);
    } else {
      const cellIndices = this.dataLayer.getCellIndicesForPage(pageId);
      if (
        cellIndices === null ||
        typeof cellIndices !== 'object' ||
        !Number.isSafeInteger(cellIndices.length) ||
        cellIndices.length < 0
      ) {
        throw new ContractError('page-selector-cell-indices',
          `Page selector cell indices for "${pageId}" must be an array or typed array`
        );
      }
      cellCount = cellIndices.length;
    }
    if (!Number.isSafeInteger(cellCount) || cellCount < 0) {
      throw new ContractError('page-selector-cell-count',
        `Page selector cell count for "${pageId}" must be a non-negative safe integer`
      );
    }
    return cellCount;
  }

  /**
   * Require a page to exist and contain cells before it can be selected.
   * @param {string} pageId
   * @param {Array<{id: string}>} pages
   */
  _requireSelectablePage(pageId, pages) {
    const page = pages.find(candidate => candidate.id === pageId);
    if (!page) {
      throw Object.assign(new Error(`Page selector page "${pageId}" was not found`), { code: 'page-selector-page-missing' });
    }
    if (this._getCellCount(pageId) === 0) {
      throw Object.assign(new RangeError(
        `Page selector page "${pageId}" has zero cells and cannot be selected`
      ), { code: 'page-selector-page-empty' });
    }
  }

  /**
   * Validate one exact page selection.
   * @param {unknown} pageIds
   * @param {Array<{id: string}>} pages
   * @param {string} label
   * @returns {Set<string>}
   */
  _requireSelection(pageIds, pages, label) {
    if (!Array.isArray(pageIds)) {
      throw new ContractError('page-selector-list', `${label} must be an array`);
    }
    const selection = new Set();
    for (const pageId of pageIds) {
      if (typeof pageId !== 'string' || pageId.length === 0) {
        throw new ContractError('page-selector-page-id', `${label} IDs must be non-empty strings`);
      }
      this._requireSelectablePage(pageId, pages);
      if (selection.has(pageId)) {
        throw new ContractError('page-selector-page-twice',
          `Page selector page "${pageId}" is selected more than once`
        );
      }
      selection.add(pageId);
    }
    return selection;
  }

  /**
   * What a fresh selector shows and Select all selects (`defaultPageIds`).
   * @param {Array<{id: string, _derived?: Object}>} pages
   * @returns {string[]}
   */
  _getSelectionCandidates(pages) {
    return defaultPageIds(pages, pageId => this._getCellCount(pageId));
  }

  /**
   * Get the currently active page ID (for dynamic mode)
   * @returns {string|null}
   */
  _getActivePageId() {
    if (typeof this.dataLayer.getActiveHighlightPageId !== 'function') {
      throw new ContractError('page-selector-active-page-reader',
        'Dynamic page selection requires dataLayer.getActiveHighlightPageId()'
      );
    }
    const activePageId = this.dataLayer.getActiveHighlightPageId();
    if (activePageId === null) {
      return null;
    }
    if (typeof activePageId !== 'string' || activePageId.length === 0) {
      throw new ContractError('page-selector-active-page-id', 'The active highlight page ID must be null or a non-empty string');
    }
    const pages = this._basePages.length > 0 ? this._basePages : this._getPages();
    if (!pages.some(page => page.id === activePageId)) {
      throw Object.assign(new Error(`Active highlight page not found: ${activePageId}`), { code: 'page-selector-active-page-missing' });
    }
    return activePageId;
  }

  /**
   * Get the currently active page name (for dynamic mode)
   * @returns {string}
   */
  _getActivePageName() {
    const activePageId = this._getActivePageId();
    return activePageId ? this._getPageName(activePageId) : '';
  }

  /**
   * Get page name by ID
   * @param {string} pageId
   * @returns {string}
   */
  _getPageName(pageId) {
    const pages = this._getPages();
    const page = pages.find(candidate => candidate.id === pageId);
    if (!page) {
      throw Object.assign(new Error(`Page selector page not found: ${pageId}`), { code: 'page-selector-page-missing' });
    }
    return page.name;
  }

  // ===========================================================================
  // Public API
  // ===========================================================================

  /**
   * The pages it shows as chosen; none while it follows the active page.
   * @returns {string[]}
   */
  getSelectedPages() {
    return Array.from(this._selectedPages);
  }

  /** The choice it shows: pages, or null where it follows the active page. @returns {string[]|null} */
  getChoice() {
    return this._isDynamicMode ? null : this.getSelectedPages();
  }

  /**
   * Show another choice, made elsewhere, with the pages there are now.
   * @param {string[]|null} pageIds - As `getChoice`; null only where it can follow the active page
   */
  showChoice(pageIds) {
    if (pageIds === null && !this.supportsDynamicMode) {
      throw new ContractError('page-selector-no-dynamic', 'This page selector does not support dynamic mode');
    }
    this._selectedPages = this._requireSelection(pageIds ?? [], this._getPages(), 'Page selector choice');
    this._isDynamicMode = pageIds === null || (this.supportsDynamicMode && pageIds.length === 0);
    this.refresh();
  }

  /**
   * Update cell counts display (call after highlights change)
   */
  updateCounts() {
    if (!this.container) return;
    const pages = this._getPages();
    const rendered = this._pagesById instanceof Map
      && this._tabsContainer?.isConnected === true
      && this._pagesById.size === pages.length
      && pages.every(page => this._pagesById.get(page.id) !== undefined);
    // A changed page set (or a selection the new counts invalidate) needs the
    // full rebuild; otherwise only the counts and availability change, which
    // are written into the existing chips.
    const selectionStillValid = [...this._selectedPages].every(
      pageId => this._getCellCount(pageId) > 0
    );
    if (!rendered || !selectionStillValid
      || (this.supportsDynamicMode && !this._isDynamicMode && this._selectedPages.size === 0)) {
      this.refresh();
      return;
    }
    let availabilityChanged = false;
    for (const page of pages) {
      const chip = this._findChip(page.id);
      if (chip === null) continue;
      const cellCount = this._getCellCount(page.id);
      const selectable = cellCount > 0;
      if ((chip.dataset.selectable === 'true') !== selectable) {
        availabilityChanged = true;
        break;
      }
      const countSpan = chip.querySelector('.chip-count');
      const text = formatCompactCount(cellCount);
      if (countSpan !== null) writeText(countSpan, text);
      const label = [
        page.name,
        page._derived ? 'derived page' : null,
        selectable ? formatCells(cellCount) : 'no cells, cannot be selected'
      ].filter(Boolean).join(', ');
      chip.setAttribute('aria-label', label);
    }
    if (availabilityChanged) {
      this.refresh();
      return;
    }
    this._syncTabs(pages);
    this._updateModeIndicator();
  }

  /**
   * Refresh the component (call when pages change externally)
   * Also updates the dynamic tab if active page changed
   */
  refresh() {
    if (!this.container) return;
    // A page added, removed or emptied elsewhere builds the chips again:
    // never under a press on them (`ui/core/press-hold.js`). A selector not
    // in a page (a test's) has no press to wait for.
    if (this.container.ownerDocument?.defaultView != null) {
      this._pressLifecycle ??= new AbortController();
      this._holdForPress ??= createPressHold(this.container, this._pressLifecycle.signal);
      this._holdForPress(() => this._refreshNow());
      return;
    }
    this._refreshNow();
  }

  /** `refresh` as it runs once no press holds it. */
  _refreshNow() {
    if (!this.container) return;

    // A page that is gone, or holds no cell now, is no longer shown as chosen.
    const there = new Set(this._getPages().map(page => page.id));
    for (const pageId of this._selectedPages) {
      if (!there.has(pageId) || this._getCellCount(pageId) === 0) this._selectedPages.delete(pageId);
    }
    if (this.supportsDynamicMode && this._selectedPages.size === 0) this._isDynamicMode = true;
    this.render();
  }

  /**
   * The color every page this selector offers is drawn in, as its swatch
   * shows it (`_resolvePageColor`): what a plot colors the pages by, so a
   * plot and its swatches agree whatever order the pages were picked in.
   * @returns {Map<string, string>}
   */
  getPageColors() {
    return new Map(this._getPages().map((page, index) => [page.id, this._resolvePageColor(page, index)]));
  }

  /**
   * Destroy and cleanup
   */
  destroy() {
    this._pressLifecycle?.abort();
    this._selectedPages.clear();
    this._modeIndicatorEl = null;
    this._selectAllButton = null;
    this._pagesById = null;
    this._chipsById = null;
    if (this.container) {
      this.container.innerHTML = '';
    }
  }
}

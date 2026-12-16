/**
 * CategoryBuilder - Create a user-defined categorical field from highlight pages.
 *
 * This is a development-phase UI tool that:
 * - Lets users drag highlight pages into a "builder" list
 * - Resolves overlaps with a selectable strategy (first/last/new label/intersections)
 * - Optionally assigns an "uncovered" label for cells not present in any page
 * - Dispatches the action `field.create-from-pages` (pages and the field by
 *   name) to materialize the field
 *
 * The builder UI is intentionally excluded from state serialization via
 * `data-state-serializer-skip` on the container element.
 */

import { notices } from '../../utils/notices.js';
import { setControlAvailability } from '../utils/control-availability.js';
import { bindDropZone } from './components/drop-zone.js';
import { createPressHold } from './core/press-hold.js';
import { StyleManager } from '../../utils/style-manager.js';
import { rgbToCss } from '../../data/palettes.js';
import { pageFieldPalette } from '../registries/user-defined-fields.js';
import { ICONS, bindDisclosure, createIconButton } from './components/controls.js';
import { formatCount, formatCountOf, formatOpenCells, formatCompactCount } from '../../utils/format-units.js';
import { FieldSource, OverlapStrategy, UNASSIGNED_LABEL } from '../utils/field-constants.js';
import {
  intersectionMembership,
  orderedMembership,
  parseIntersectionKey,
  orderedPageCounts
} from '../utils/page-membership.js';
import {
  MAX_CATEGORICAL_CATEGORIES
} from '../../data/categorical-storage-contract.js';
import { renderCategoryBuilderDom } from './category-builder/dom.js';
import { formatIntersectionLabel, renderIntersectionLabelInputs } from './category-builder/intersections.js';
import {
  announceKeyboardMove,
  createKeyboardMove,
  getKeyboardMoveInstructionsId
} from './keyboard-move.js';
import { requireObjectRecord } from '../../utils/exact-record.js';
import { getActions } from '../actions/index.js';
import { dispatchFromControl, reportActionFailure } from '../actions/control-dispatch.js';
import { ActionRefused } from '../actions/dispatcher.js';
import { requireNewCategoryLabel, requireNewName } from '../actions/targets/fields.js';
import { failureDetails, sayFailure } from '../../utils/errors.js';
import { isHexColor } from '../../utils/hex-color.js';
import { openADatasetTo } from '../../words/no-dataset.js';
import { createShape } from './components/shape.js';

const DROP_MIME = 'application/x-highlight-page';

/**
 * What the builder still waits for, said quietly (never as a refusal): no
 * page added yet, no name typed yet.
 */
const INCOMPLETE_PAGES = 'Add a highlight page to start.';
const INCOMPLETE_NAME = 'Name the new column.';
const INCOMPLETE = new Set([INCOMPLETE_PAGES, INCOMPLETE_NAME]);

/**
 * Every state event that can change what the preview describes.
 *
 * The preview is the only account a user gets of the column they are about to
 * create: the per-category counts, whether any cell is claimed twice, whether
 * any cell is claimed at all, and which overlap combinations exist. All four
 * are read from the highlight pages' group membership.
 *
 * `page:changed` announces only the page inventory — created, renamed,
 * recolored, switched, deleted. Adding a lasso to a page, disabling a group,
 * or clearing one announces `highlight:changed` instead. Listening to the first
 * alone would leave the preview describing the selection as it stood before the
 * user's most recent one, while the Create button stays enabled and the column
 * that appears does not match the numbers on screen.
 */
/** Whether two `_previewInputs` describe the same cells. */
function samePreviewInputs(left, right) {
  if (left === null || right === null) return false;
  if (left.strategy !== right.strategy || left.pointCount !== right.pointCount) return false;
  if (left.pages.length !== right.pages.length) return false;
  for (let index = 0; index < left.pages.length; index++) {
    const a = left.pages[index];
    const b = right.pages[index];
    if (a.pageId !== b.pageId || a.lists.length !== b.lists.length) return false;
    for (let list = 0; list < a.lists.length; list++) {
      if (a.lists[list] !== b.lists[list]) return false;
    }
  }
  return true;
}

export const PREVIEW_INVALIDATING_EVENTS = Object.freeze([
  'page:changed',
  'highlight:changed'
]);

const STRATEGIES = new Set([
  OverlapStrategy.FIRST,
  OverlapStrategy.LAST,
  OverlapStrategy.OVERLAP_LABEL,
  OverlapStrategy.INTERSECTIONS
]);

function requireMethod(owner, methodName, label) {
  requireObjectRecord(owner, label);
  if (typeof owner[methodName] !== 'function') {
    throw new TypeError(`${label} must implement ${methodName}()`);
  }
}

function requireIdentifier(value, label) {
  if (
    typeof value !== 'string'
    || value.length === 0
    || value !== value.trim()
  ) {
    throw new TypeError(`${label} must be a non-empty trimmed string`);
  }
  return value;
}

function requireCanonicalIndex(value, length, label) {
  if (
    typeof value !== 'string'
    || !/^(0|[1-9][0-9]*)$/.test(value)
  ) {
    throw new TypeError(
      `${label} must be a canonical non-negative integer`
    );
  }
  const index = Number(value);
  if (
    !Number.isSafeInteger(index)
    || index < 0
    || index >= length
  ) {
    throw new RangeError(`${label} is outside its exact inventory`);
  }
  return index;
}

function requireCount(value, maximum, label) {
  if (
    !Number.isSafeInteger(value)
    || value < 0
    || value > maximum
  ) {
    throw new RangeError(
      `${label} must be an integer between 0 and ${maximum}`
    );
  }
  return value;
}

function requireCountDifference(total, used, label) {
  requireCount(used, total, `${label} used count`);
  return total - used;
}

function requireHexColor(value, label) {
  if (
    typeof value !== 'string'
    || !isHexColor(value)
  ) {
    throw new TypeError(`${label} must be an exact six-digit hex color`);
  }
  return value;
}

function requireError(value, label) {
  if (!(value instanceof Error)) {
    throw new TypeError(`${label} must fail with an Error`);
  }
  if (typeof value.message !== 'string' || value.message.length === 0) {
    throw new TypeError(`${label} Error must own a non-empty message`);
  }
  return value;
}

function cleanupAll(cleanups, message) {
  const errors = [];
  for (const cleanup of cleanups) {
    try {
      cleanup();
    } catch (error) {
      errors.push(error);
    }
  }
  if (errors.length === 1) throw errors[0];
  if (errors.length > 1) throw new AggregateError(errors, message);
}

export class CategoryBuilder {
  constructor(state, containerEl) {
    this._state = state;
    this._container = containerEl;
    this._initialized = false;
    this._unsubscribeStateEvents = [];
    this._lifecycle = null;
    this._droppedItemsLifecycle = null;
    this._intersectionInputsLifecycle = null;
    this._document = null;
    this._view = null;

    this._isOpen = false;
    this._droppedPages = []; // [{ pageId, label, originalName }]
    this._preview = null; // { overlapCount, uncoveredCount, pageCounts }
    this._previewKey = null;
    this._intersectionLabels = {}; // intersection key -> label

    this._els = {};
  }

  init() {
    if (this._initialized) {
      throw new Error('Category builder is already initialized');
    }
    if (this._container === null || typeof this._container !== 'object') {
      throw new TypeError(
        'Category builder requires one document-owned HTMLElement'
      );
    }
    const ownerDocument = this._container.ownerDocument;
    if (ownerDocument === null || ownerDocument === undefined) {
      throw new TypeError(
        'Category builder requires one document-owned HTMLElement'
      );
    }
    const view = ownerDocument.defaultView;
    if (
      view === null
      || view === undefined
      || !(this._container instanceof view.HTMLElement)
    ) {
      throw new TypeError(
        'Category builder requires one document-owned HTMLElement'
      );
    }
    for (const methodName of [
      'getFields',
      'getHighlightedCellCountForPage',
      'getHighlightPageColor',
      'on'
    ]) {
      requireMethod(this._state, methodName, 'Category builder state');
    }
    if (
      !Number.isSafeInteger(this._state.pointCount)
      || this._state.pointCount < 0
    ) {
      throw new TypeError(
        'Category builder state requires a non-negative pointCount'
      );
    }
    this._requirePageInventory();

    this._document = ownerDocument;
    this._view = view;
    this._lifecycle = new view.AbortController();
    this._initialized = true;
    const unsubscribers = [];
    try {
      this._render();
      this._bind();
      this._syncDatasetAvailability();
      // The drop zone renders its own contents, including the list of pages
      // still available to add; nothing else pulls that list on startup.
      this._renderDroppedItems();

      // Keep colors, names, counts, and the preview synchronized with both the
      // page inventory and the cells those pages hold. The redraw waits for a
      // press inside the builder to end, so the press is not lost to a rebuilt row.
      const holdForPress = createPressHold(this._container, this._lifecycle.signal);
      for (const eventName of PREVIEW_INVALIDATING_EVENTS) {
        const unsubscribe = this._state.on(
          eventName,
          () => holdForPress(() => this._resyncFromState())
        );
        if (typeof unsubscribe !== 'function') {
          throw new TypeError(
            `Category builder "${eventName}" subscription must return an `
            + 'unsubscribe function'
          );
        }
        unsubscribers.push(unsubscribe);
      }
      this._unsubscribeStateEvents = unsubscribers;
    } catch (error) {
      const setupError = requireError(
        error,
        'Category builder initialization'
      );
      const cleanups = unsubscribers.map(
        unsubscribe => () => unsubscribe()
      );
      cleanups.push(
        () => this._abortRenderLifecycles(),
        () => this._lifecycle.abort(),
        () => this._container.replaceChildren()
      );
      try {
        cleanupAll(
          cleanups,
          'Category builder initialization cleanup failed'
        );
      } catch (cleanupError) {
        this._resetLifecycleState();
        throw new AggregateError(
          [setupError, cleanupError],
          'Category builder initialization and cleanup failed'
        );
      }
      this._resetLifecycleState();
      throw setupError;
    }
  }

  _assertInitialized() {
    if (
      !this._initialized
      || this._document === null
      || this._view === null
      || this._lifecycle === null
    ) {
      throw new Error('Category builder is not initialized');
    }
  }

  /**
   * Re-read everything the builder shows from the current highlight state.
   *
   * The preview is recomputed only when what it counts moved: its key
   * (`_previewInputs`) holds each dropped page's enabled cell lists, which a
   * page's cells cannot move without replacing. A rename or recolor (a
   * color drag fires one per input event) keeps the preview.
   */
  _resyncFromState() {
    this._assertInitialized();
    this._syncDatasetAvailability();
    this._reconcileDroppedPages();
    this._renderDroppedItems();
    this._updatePreview(true);
    this._updateConfirmState();
  }

  _resetLifecycleState() {
    this._initialized = false;
    this._unsubscribeStateEvents = [];
    this._lifecycle = null;
    this._droppedItemsLifecycle = null;
    this._intersectionInputsLifecycle = null;
    this._document = null;
    this._view = null;
    this._els = {};
  }

  _requirePageInventory() {
    if (!Array.isArray(this._state.highlightPages)) {
      throw new TypeError(
        'Category builder state highlightPages must be an array'
      );
    }
    const ids = new Set();
    for (
      let pageIndex = 0;
      pageIndex < this._state.highlightPages.length;
      pageIndex++
    ) {
      const page = requireObjectRecord(
        this._state.highlightPages[pageIndex],
        `Highlight page ${pageIndex}`
      );
      const pageId = requireIdentifier(
        page.id,
        `Highlight page ${pageIndex} id`
      );
      requireIdentifier(
        page.name,
        `Highlight page ${pageIndex} name`
      );
      if (ids.has(pageId)) {
        throw new Error(`Highlight page id "${pageId}" is duplicated`);
      }
      ids.add(pageId);
      if (!Array.isArray(page.highlightedGroups)) {
        throw new TypeError(
          `Highlight page "${pageId}" highlightedGroups must be an array`
        );
      }
    }
    return this._state.highlightPages;
  }

  _getPage(pageId) {
    requireIdentifier(pageId, 'Highlight page id');
    const matches = this._requirePageInventory().filter(
      page => page.id === pageId
    );
    if (matches.length !== 1) {
      throw new Error(
        `Highlight page "${pageId}" is not present exactly once`
      );
    }
    return matches[0];
  }

  _reconcileDroppedPages() {
    const pagesById = new Map(
      this._requirePageInventory().map(page => [page.id, page])
    );
    this._droppedPages = this._droppedPages.flatMap(
      (droppedPage, droppedIndex) => {
        requireObjectRecord(droppedPage, `Dropped page ${droppedIndex}`);
        requireIdentifier(
          droppedPage.pageId,
          `Dropped page ${droppedIndex} id`
        );
        const page = pagesById.get(droppedPage.pageId);
        if (page === undefined) return [];
        if (typeof droppedPage.label !== 'string') {
          throw new TypeError(
            `Dropped page ${droppedIndex} label must be a string`
          );
        }
        return [{
          pageId: droppedPage.pageId,
          label: droppedPage.label,
          originalName: page.name
        }];
      }
    );
  }

  _abortRenderLifecycles() {
    if (this._droppedItemsLifecycle !== null) {
      this._droppedItemsLifecycle.abort();
      this._droppedItemsLifecycle = null;
    }
    if (this._intersectionInputsLifecycle !== null) {
      this._intersectionInputsLifecycle.abort();
      this._intersectionInputsLifecycle = null;
    }
  }

  _clearIntersectionInputs() {
    if (this._intersectionInputsLifecycle !== null) {
      this._intersectionInputsLifecycle.abort();
      this._intersectionInputsLifecycle = null;
    }
    this._els.intersectionList.replaceChildren();
  }

  _syncDatasetAvailability() {
    this._assertInitialized();
    if (
      !Number.isSafeInteger(this._state.pointCount)
      || this._state.pointCount < 0
    ) {
      throw new TypeError(
        'Category builder state requires a non-negative pointCount'
      );
    }
    const available = this._state.pointCount > 0;
    this._els.toggle.disabled = !available;
    this._els.toggle.setAttribute(
      'aria-disabled',
      available ? 'false' : 'true'
    );
    this._els.dropzone.setAttribute(
      'aria-disabled',
      available ? 'false' : 'true'
    );
    this._els.dropzone.classList.toggle('disabled', !available);
    if (!available) {
      this._droppedPages = [];
      this._isOpen = false;
      this._setExpanded(false);
      this._renderDroppedItems();
      this._updatePreview(true);
    }
  }

  _render() {
    this._assertInitialized();
    this._els = renderCategoryBuilderDom(this._container);
  }

  _bind() {
    this._assertInitialized();
    const {
      toggle,
      panel,
      dropzone,
      pageSelect,
      addPageBtn,
      uncoveredKeep,
      uncoveredLabel,
      overlapLabel,
      fieldName,
      confirmBtn,
      cancelBtn
    } = this._els;
    const signal = this._lifecycle.signal;

    this._setExpanded = bindDisclosure({
      header: toggle,
      content: panel,
      expanded: this._isOpen,
      onToggle: expanded => {
        this._isOpen = expanded;
      },
      signal
    });

    bindDropZone(dropzone, {
      onDrop: dataTransfer => {
        const pageId = dataTransfer.getData(DROP_MIME);
        if (pageId.length === 0) return;
        this._addPage(pageId);
      },
      dragClass: 'dragover',
      signal
    });

    // Dragging a highlight page tab in was the only way to fill this zone, and
    // a tab is not focusable, so the Create button could never leave its
    // disabled state without a mouse. Choosing a page and pressing Add is the
    // same operation, spelled as controls both inputs can reach.
    addPageBtn.addEventListener('click', () => {
      const pageId = pageSelect.value;
      if (pageId.length === 0) return;
      this._addPage(pageId);
    }, { signal });

    uncoveredLabel.addEventListener('input', () => {
      this._updatePreview(true);
      this._updateConfirmState();
    }, { signal });
    // Cells on no page keep their category of a field: split one label of an
    // annotation with a page per new label, every other cell keeping its label.
    uncoveredKeep.addEventListener('change', () => {
      this._updatePreview(true);
      this._updateConfirmState();
    }, { signal });
    overlapLabel.addEventListener('input', () => {
      this._updatePreview(true);
      this._updateConfirmState();
    }, { signal });
    fieldName.addEventListener(
      'input',
      () => this._updateConfirmState(),
      { signal }
    );
    const radios = panel.querySelectorAll(
      'input[name="overlap-strategy"]'
    );
    if (radios.length !== STRATEGIES.size) {
      throw new Error(
        'Category builder must render every overlap strategy exactly once'
      );
    }
    radios.forEach(radio => {
      if (!(radio instanceof this._view.HTMLInputElement)) {
        throw new TypeError(
          'Category builder overlap strategy controls must be inputs'
        );
      }
      radio.addEventListener('change', () => {
        this._updatePreview(true);
        this._updateConfirmState();
      }, { signal });
    });

    confirmBtn.addEventListener(
      'click',
      () => this._handleConfirm(),
      { signal }
    );
    cancelBtn.addEventListener(
      'click',
      () => this._handleCancel(),
      { signal }
    );
  }

  _addPage(pageId) {
    this._assertInitialized();
    if (this._state.pointCount === 0) {
      throw new Error(
        'Category builder is disabled until a dataset is loaded'
      );
    }
    requireIdentifier(pageId, 'Dropped highlight page id');
    if (this._droppedPages.some((p) => p.pageId === pageId)) return;
    const page = this._getPage(pageId);

    this._droppedPages.push({
      pageId,
      label: page.name,
      originalName: page.name
    });

    this._renderDroppedItems();
    this._updatePreview(true);
    this._updateConfirmState();
    this._announce(
      `${page.name} added. The new column now has `
      + `${formatCountOf(this._droppedPages.length, 'category label')}.`
    );
  }

  /**
   * Move one dropped page to another page's position.
   *
   * The pointer reorder and the keyboard reorder both land here, so neither
   * input can drift into a different notion of what a reorder does.
   */
  _movePage(fromIndex, toIndex) {
    this._assertInitialized();
    if (
      !Number.isSafeInteger(fromIndex)
      || !Number.isSafeInteger(toIndex)
      || fromIndex < 0
      || toIndex < 0
      || fromIndex >= this._droppedPages.length
      || toIndex >= this._droppedPages.length
    ) {
      throw new RangeError(
        'Category builder page move is outside its exact inventory'
      );
    }
    if (fromIndex === toIndex) return;
    const [moved] = this._droppedPages.splice(fromIndex, 1);
    requireObjectRecord(moved, 'Dragged page');
    this._droppedPages.splice(toIndex, 0, moved);
    this._renderDroppedItems();
    this._updatePreview(true);
    this._updateConfirmState();
    return moved;
  }

  _announce(message) {
    announceKeyboardMove(this._document, message);
  }

  /**
   * Offer every highlight page that is not already a category label.
   *
   * A `draggable` page tab is not focusable and publishes nothing a keyboard
   * can act on, so it cannot be the drop zone's only source.
   */
  _renderPageSources() {
    this._assertInitialized();
    const { pageSelect, addPageBtn } = this._els;
    const added = new Set(this._droppedPages.map((p) => p.pageId));
    const available = this._requirePageInventory().filter(
      page => !added.has(page.id)
    );
    const usable = available.length > 0 && this._state.pointCount > 0;
    const previous = pageSelect.value;

    const options = available.map(page => {
      const option = this._document.createElement('option');
      option.value = page.id;
      option.textContent = page.name;
      return option;
    });
    if (!usable) {
      const option = this._document.createElement('option');
      option.value = '';
      option.textContent = available.length === 0
        ? 'All pages added'
        : 'No pages yet';
      options.push(option);
    }
    pageSelect.replaceChildren(...options);
    if (usable && available.some(page => page.id === previous)) {
      pageSelect.value = previous;
    }
    setControlAvailability(pageSelect, usable ? null
      : this._state.pointCount === 0 ? 'no dataset is open'
        : this._requirePageInventory().length === 0 ? 'there is no highlight page yet; highlight cells to make one'
          : 'every highlight page is already a category here');
    addPageBtn.disabled = !usable;
  }

  _renderDroppedItems() {
    this._assertInitialized();
    const { items, placeholder } = this._els;
    if (this._droppedItemsLifecycle !== null) {
      this._droppedItemsLifecycle.abort();
    }
    this._droppedItemsLifecycle = new this._view.AbortController();
    const signal = this._droppedItemsLifecycle.signal;
    this._renderPageSources();

    if (this._droppedPages.length === 0) {
      placeholder.hidden = false;
      items.replaceChildren();
      return;
    }

    placeholder.hidden = true;
    const fragment = this._document.createDocumentFragment();

    this._droppedPages.forEach((p, idx) => {
      requireObjectRecord(p, `Dropped page ${idx}`);
      // The page must be one of the inventory's.
      this._getPage(p.pageId);
      if (typeof p.label !== 'string') {
        throw new TypeError(
          `Dropped page ${idx} label must be a string`
        );
      }
      requireIdentifier(
        p.originalName,
        `Dropped page ${idx} original name`
      );
      const pageColor = requireHexColor(
        this._state.getHighlightPageColor(p.pageId),
        `Highlight page "${p.pageId}" color`
      );
      const pageCount = requireCount(
        this._state.getHighlightedCellCountForPage(p.pageId),
        this._state.pointCount,
        `Highlight page "${p.pageId}" count`
      );

      const row = this._document.createElement('div');
      row.className = 'dropzone-item';
      row.draggable = true;
      row.dataset.idx = String(idx);
      row.setAttribute('role', 'listitem');

      const colorIndicator = this._document.createElement('span');
      colorIndicator.className = 'color-swatch';
      StyleManager.setVariable(colorIndicator, '--swatch-color', pageColor);
      colorIndicator.title = 'Click to change page color';

      const colorInput = this._document.createElement('input');
      colorInput.type = 'color';
      colorInput.className = 'color-swatch-input';
      colorInput.value = pageColor;
      colorInput.title = 'Click to change page color';
      colorInput.setAttribute('aria-label', `Highlight color for ${p.originalName}`);
      colorInput.addEventListener('input', () => {
        const newColor = requireHexColor(
          colorInput.value,
          'Highlight page color input'
        );
        StyleManager.setVariable(colorIndicator, '--swatch-color', newColor);
        // The page's color everywhere: a highlight action (one history step
        // per page for a drag), named by the page's name.
        const name = this._getPage(p.pageId)?.name;
        if (name === undefined) return;
        void dispatchFromControl(
          'highlight.page.recolor',
          { page: name, color: newColor },
          { failure: 'Recoloring the highlight page failed', category: 'highlight' }
        );
      }, { signal });
      colorInput.addEventListener(
        'click',
        event => event.stopPropagation(),
        { signal }
      );
      colorIndicator.appendChild(colorInput);

      // The handle carried a `Drag to reorder` tooltip and nothing else: no
      // role, no tab stop, no keys. It is the pick-up handle for the shared
      // keyboard move grammar now, and still the pointer drag grip.
      const handle = this._document.createElement('span');
      handle.className = 'dropzone-item-handle';
      handle.title = 'Drag to reorder';
      handle.append(createShape('grip', this._document));
      handle.setAttribute('role', 'button');
      handle.setAttribute('tabindex', '0');
      handle.setAttribute('aria-roledescription', 'movable category label');
      handle.setAttribute(
        'aria-label',
        `Move ${p.label.trim().length > 0 ? p.label : p.originalName}`
      );
      handle.setAttribute(
        'aria-describedby',
        getKeyboardMoveInstructionsId(this._document)
      );
      handle.setAttribute('aria-keyshortcuts', 'Enter Space');

      const input = this._document.createElement('input');
      input.type = 'text';
      input.className = 'obs-select dropzone-item-label';
      input.setAttribute('aria-label', `Category label for ${p.originalName}`);
      input.value = p.label;
      input.dataset.idx = String(idx);
      input.addEventListener('input', () => {
        const i = requireCanonicalIndex(
          input.dataset.idx,
          this._droppedPages.length,
          'Dropped page label index'
        );
        this._droppedPages[i].label = input.value;
        source.hidden = input.value === p.originalName;
        this._updatePreview(true);
        this._updateConfirmState();
      }, { signal });

      // The page a renamed label comes from; a label that is the page's name
      // says it already.
      const source = this._document.createElement('span');
      source.className = 'dropzone-item-source';
      source.textContent = p.originalName;
      source.title = `From the page ${p.originalName}`;
      source.hidden = p.label === p.originalName;

      const count = this._document.createElement('span');
      count.className = 'dropzone-item-count';
      count.textContent = formatCompactCount(pageCount);

      const remove = createIconButton({
        label: `Remove ${p.originalName}`,
        icon: ICONS.close,
        tone: 'danger'
      });
      remove.addEventListener('click', () => {
        const removedLabel = this._droppedPages[idx].label;
        this._droppedPages.splice(idx, 1);
        this._renderDroppedItems();
        this._updatePreview(true);
        this._updateConfirmState();
        this._announce(
          `${removedLabel} removed. The new column now has `
          + `${formatCountOf(this._droppedPages.length, 'category label')}.`
        );
      }, { signal });

      row.appendChild(colorIndicator);
      row.appendChild(handle);
      row.appendChild(input);
      row.appendChild(source);
      row.appendChild(count);
      row.appendChild(remove);
      fragment.appendChild(row);
    });

    items.replaceChildren(fragment);
    this._setupReordering(items);
  }

  _setupReordering(container) {
    this._assertInitialized();
    if (this._droppedItemsLifecycle === null) {
      throw new Error(
        'Category builder dropped-item lifecycle is unavailable'
      );
    }
    const signal = this._droppedItemsLifecycle.signal;
    let draggedIdx = null;

    container.querySelectorAll('.dropzone-item').forEach((item) => {
      this._bindHandleKeyboardMove(container, item, signal);

      item.addEventListener('dragstart', (e) => {
        draggedIdx = requireCanonicalIndex(
          item.dataset.idx,
          this._droppedPages.length,
          'Dragged page index'
        );
        item.classList.add('dragging');
        if (e.dataTransfer === null) {
          throw new TypeError('Page dragstart requires DataTransfer');
        }
        e.dataTransfer.effectAllowed = 'move';
      }, { signal });

      item.addEventListener('dragend', () => {
        draggedIdx = null;
        item.classList.remove('dragging');
        container.querySelectorAll('.dropzone-item').forEach((el) => el.classList.remove('drag-over'));
      }, { signal });

      item.addEventListener('dragover', (e) => {
        e.preventDefault();
        if (e.dataTransfer === null) {
          throw new TypeError('Page dragover requires DataTransfer');
        }
        e.dataTransfer.dropEffect = 'move';
      }, { signal });

      item.addEventListener('dragenter', () => {
        const targetIdx = requireCanonicalIndex(
          item.dataset.idx,
          this._droppedPages.length,
          'Page drag target index'
        );
        if (draggedIdx !== null && draggedIdx !== targetIdx) {
          item.classList.add('drag-over');
        }
      }, { signal });

      item.addEventListener(
        'dragleave',
        () => item.classList.remove('drag-over'),
        { signal }
      );

      item.addEventListener('drop', (e) => {
        e.preventDefault();
        item.classList.remove('drag-over');
        const targetIdx = requireCanonicalIndex(
          item.dataset.idx,
          this._droppedPages.length,
          'Page drop target index'
        );
        if (draggedIdx === null || draggedIdx === targetIdx) return;

        const fromIdx = draggedIdx;
        draggedIdx = null;
        this._movePage(fromIdx, targetIdx);
      }, { signal });
    });
  }

  /**
   * Give one row's grip the shared pick-up / aim / drop / cancel grammar.
   *
   * The aimed row is painted with `drag-over`, the same class the pointer path
   * applies on `dragenter`, so both inputs show the identical destination.
   */
  _bindHandleKeyboardMove(container, item, signal) {
    const handle = item.querySelector('.dropzone-item-handle');
    if (!(handle instanceof this._view.HTMLElement)) {
      throw new TypeError('Category builder row requires one move handle');
    }
    const sourceIndex = requireCanonicalIndex(
      item.dataset.idx,
      this._droppedPages.length,
      'Movable page index'
    );

    const move = createKeyboardMove({
      ownerDocument: this._document,
      describeSource: () => this._droppedPages[sourceIndex].label,
      listTargets: () => Array.from(
        container.querySelectorAll('.dropzone-item')
      ).flatMap((candidate) => {
        const index = requireCanonicalIndex(
          candidate.dataset.idx,
          this._droppedPages.length,
          'Page move destination index'
        );
        if (index === sourceIndex) return [];
        return [{
          element: candidate,
          index,
          label: `position ${index + 1}, ${this._droppedPages[index].label}`
        }];
      }),
      onAim: (aimed, previous) => {
        previous?.element.classList.remove('drag-over');
        aimed?.element.classList.add('drag-over');
      },
      onCommit: (aimed) => {
        const moved = this._movePage(sourceIndex, aimed.index);
        this._announce(
          `${moved.label} moved to position ${aimed.index + 1} `
          + `of ${this._droppedPages.length}.`
        );
        const nextHandle = container.querySelector(
          `.dropzone-item[data-idx="${aimed.index}"] .dropzone-item-handle`
        );
        nextHandle?.focus();
      },
      onPickStateChange: (picked) => {
        item.classList.toggle('dragging', picked);
      },
      emptyMessage: 'There is no other category label to move this one past.'
    });

    handle.addEventListener(
      'keydown',
      (event) => { move.handleKeydown(event); },
      { signal }
    );
    handle.addEventListener('blur', () => move.cancel(), { signal });
  }

  _getOverlapStrategy() {
    this._assertInitialized();
    const radio = this._els.panel.querySelector(
      'input[name="overlap-strategy"]:checked'
    );
    if (!(radio instanceof this._view.HTMLInputElement)) {
      throw new Error(
        'Category builder requires one selected overlap strategy'
      );
    }
    if (!STRATEGIES.has(radio.value)) {
      throw new TypeError(
        `Category builder overlap strategy "${radio.value}" is unsupported`
      );
    }
    return radio.value;
  }

  /**
   * What the preview counts: the strategy, the dataset size, and each dropped
   * page with the cell lists of its enabled groups (compared by identity: a
   * highlight list is replaced, never written in place).
   * @private
   */
  _previewInputs(strategy) {
    return {
      strategy,
      pointCount: this._state.pointCount,
      pages: this._droppedPages.map(({ pageId }) => {
        const page = this._getPage(pageId);
        const lists = [];
        for (const group of page.highlightedGroups) {
          if (group?.enabled === true) lists.push(group.cellIndices);
        }
        return { pageId, lists };
      }),
    };
  }

  _computePreview(overlapStrategy) {
    this._assertInitialized();
    if (!STRATEGIES.has(overlapStrategy)) {
      throw new TypeError(
        `Category preview strategy "${overlapStrategy}" is unsupported`
      );
    }
    const pointCount = this._state.pointCount;
    if (!Number.isSafeInteger(pointCount) || pointCount < 1) {
      throw new TypeError(
        'Category preview requires a positive loaded pointCount'
      );
    }
    const strategy = overlapStrategy;

    // Each dropped page's enabled groups, validated as the membership is built.
    const membershipPages = this._droppedPages.map(pageInfo => {
      const pageId = pageInfo.pageId;
      const page = this._getPage(pageId);
      const groups = [];
      const groupIndices = [];
      for (
        let groupIndex = 0;
        groupIndex < page.highlightedGroups.length;
        groupIndex++
      ) {
        const group = requireObjectRecord(
          page.highlightedGroups[groupIndex],
          `Highlight page "${pageId}" group ${groupIndex}`
        );
        if (typeof group.enabled !== 'boolean') {
          throw new TypeError(
            `Highlight page "${pageId}" group ${groupIndex} requires exact enabled state`
          );
        }
        if (
          !Array.isArray(group.cellIndices)
          && !(group.cellIndices instanceof Uint32Array)
        ) {
          throw new TypeError(
            `Highlight page "${pageId}" group ${groupIndex} requires cell indices`
          );
        }
        if (!group.enabled) continue;
        groups.push(group.cellIndices);
        groupIndices.push(groupIndex);
      }
      return {
        groups,
        describeGroup: position => `Highlight page "${pageId}" group ${groupIndices[position]}`
      };
    });

    // ────────────────────────────────────────────────────────────────────
    // Intersections: every overlap combination becomes a category
    // ────────────────────────────────────────────────────────────────────
    if (strategy === OverlapStrategy.INTERSECTIONS) {
      const membership = intersectionMembership(membershipPages, pointCount);
      const intersectionRows = membership.intersections
        .map(({ key, count }) => ({ key, count }));
      const uncoveredCount = requireCountDifference(
        pointCount,
        membership.coveredCount,
        'Intersection preview'
      );
      return {
        overlapCount: membership.overlapCount,
        uncoveredCount,
        pageCounts: membership.pageCounts,
        intersectionRows
      };
    }

    if (
      strategy !== OverlapStrategy.OVERLAP_LABEL
      && strategy !== OverlapStrategy.FIRST
      && strategy !== OverlapStrategy.LAST
    ) {
      throw new TypeError(
        `Category preview strategy "${strategy}" has no implementation`
      );
    }

    // ────────────────────────────────────────────────────────────────────
    // Overlap bucket, first or last: one owner per cell
    // ────────────────────────────────────────────────────────────────────
    const membership = orderedMembership(membershipPages, pointCount);
    const pageCounts = orderedPageCounts(
      membership,
      this._droppedPages.length,
      strategy
    );
    const uncoveredCount = requireCountDifference(
      pointCount,
      membership.coveredCount,
      strategy === OverlapStrategy.OVERLAP_LABEL ? 'Overlap preview' : 'Ordered-overlap preview'
    );
    if (strategy === OverlapStrategy.OVERLAP_LABEL) {
      return {
        overlapCount: membership.overlapCount,
        uncoveredCount,
        pageCounts,
        overlapBucketCount: membership.overlapCount,
        intersectionRows: []
      };
    }
    return { overlapCount: membership.overlapCount, uncoveredCount, pageCounts, intersectionRows: [] };
  }

  _updatePreview(refreshIntersectionInputs) {
    this._assertInitialized();
    if (typeof refreshIntersectionInputs !== 'boolean') {
      throw new TypeError(
        'Category preview refreshIntersectionInputs must be exactly boolean'
      );
    }
    const {
      preview,
      conflictSection,
      conflictText,
      overlapLabelSection,
      overlapLabel,
      intersectionSection,
      uncoveredSection,
      uncoveredCount,
      uncoveredLabel
    } = this._els;

    if (this._droppedPages.length === 0) {
      preview.replaceChildren();
      conflictSection.hidden = true;
      uncoveredSection.hidden = true;
      overlapLabelSection.hidden = true;
      intersectionSection.hidden = true;
      this._clearIntersectionInputs();
      this._preview = null;
      this._previewKey = null;
      this._updateConfirmState();
      return;
    }

    const strategy = this._getOverlapStrategy();

    const nextKey = this._previewInputs(strategy);
    const shouldRecompute = !samePreviewInputs(nextKey, this._previewKey);
    if (shouldRecompute) {
      this._preview = this._computePreview(strategy);
      this._previewKey = nextKey;
    }

    conflictSection.hidden = this._preview.overlapCount === 0;
    if (!conflictSection.hidden) {
      conflictText.textContent = `${formatCountOf(this._preview.overlapCount, 'cell')} appear in multiple pages`;
    }

    uncoveredSection.hidden = this._preview.uncoveredCount === 0;
    if (!uncoveredSection.hidden) {
      uncoveredCount.textContent = formatCount(this._preview.uncoveredCount);
      this._renderKeepOptions();
    }

    overlapLabelSection.hidden =
      conflictSection.hidden
      || strategy !== OverlapStrategy.OVERLAP_LABEL;
    const pageLabelError = this._getPageLabelValidationError();
    intersectionSection.hidden =
      conflictSection.hidden
      || strategy !== OverlapStrategy.INTERSECTIONS
      || pageLabelError !== null;
    if (
      strategy === OverlapStrategy.INTERSECTIONS
      && !conflictSection.hidden
      && pageLabelError === null
    ) {
      if (refreshIntersectionInputs) {
        this._renderIntersectionLabelInputs(
          this._preview.intersectionRows
        );
      }
    } else {
      this._clearIntersectionInputs();
    }

    const categoriesWrap = this._document.createElement('div');
    categoriesWrap.className = 'preview-categories';
    // Each page's category in its page's color, the rest the palette's: the
    // colors the field is made with (`pageFieldPalette`), so the preview is
    // the result. One palette serves every row (a category's color depends
    // only on those before it), made once the rows say how many there are.
    const swatches = [];
    const pageColors = this._droppedPages.map(page => requireHexColor(
      this._state.getHighlightPageColor(page.pageId),
      `Highlight page "${page.pageId}" color`
    ));

    const addPreviewRow = ({ labelText, countValue, colorIndex, uncovered = false }) => {
      if (typeof labelText !== 'string') {
        throw new TypeError('Preview category label must be a string');
      }
      requireCount(
        countValue,
        this._state.pointCount,
        'Preview category count'
      );
      if (!Number.isSafeInteger(colorIndex) || colorIndex < 0) {
        throw new TypeError(
          'Preview category color index must be a non-negative integer'
        );
      }
      if (typeof uncovered !== 'boolean') {
        throw new TypeError(
          'Preview uncovered state must be exactly boolean'
        );
      }
      const item = this._document.createElement('div');
      item.className = uncovered ? 'preview-category uncovered' : 'preview-category';

      const swatch = this._document.createElement('span');
      swatch.className = 'preview-swatch';
      swatches.push({ swatch, colorIndex });

      const label = this._document.createElement('span');
      label.className = 'preview-label';
      label.textContent = labelText;

      const count = this._document.createElement('span');
      count.className = 'preview-count';
      count.textContent = formatCount(countValue);

      item.appendChild(swatch);
      item.appendChild(label);
      item.appendChild(count);
      categoriesWrap.appendChild(item);
    };

    const pageLabels = this._droppedPages.map((page, pageIndex) => {
      if (typeof page.label !== 'string') {
        throw new TypeError(
          `Dropped page ${pageIndex} label must be a string`
        );
      }
      return page.label.trim();
    });
    this._droppedPages.forEach((_page, i) => {
      const labelText = pageLabels[i];
      addPreviewRow({
        labelText,
        countValue: this._preview.pageCounts[i],
        colorIndex: i
      });
    });

    if (strategy === OverlapStrategy.OVERLAP_LABEL) {
      if (typeof overlapLabel.value !== 'string') {
        throw new TypeError(
          'Category builder overlap label input must be a string'
        );
      }
      addPreviewRow({
        labelText: overlapLabel.value.trim(),
        countValue: this._preview.overlapCount,
        colorIndex: this._droppedPages.length
      });
    }

    if (
      strategy === OverlapStrategy.INTERSECTIONS
      && pageLabelError === null
    ) {
      const rows = this._preview.intersectionRows;
      rows.forEach((row, idx) => {
        if (
          !Object.hasOwn(this._intersectionLabels, row.key)
          || typeof this._intersectionLabels[row.key] !== 'string'
        ) {
          throw new Error(
            `Intersection label ${row.key} is not initialized`
          );
        }
        addPreviewRow({
          labelText: this._intersectionLabels[row.key].trim(),
          countValue: row.count,
          colorIndex: this._droppedPages.length + idx
        });
      });
    }

    if (typeof uncoveredLabel.value !== 'string') {
      throw new TypeError(
        'Category builder uncovered label input must be a string'
      );
    }
    const uncoveredText = uncoveredLabel.value.trim();
    const kept = this._keptField();
    if (
      this._preview.uncoveredCount > 0
      && (kept !== null || uncoveredText.length > 0)
    ) {
      addPreviewRow({
        // Kept: each cell's own category of that column (several rows in the field, one here).
        labelText: kept === null ? uncoveredText : `Their ${kept} category`,
        countValue: this._preview.uncoveredCount,
        // The field's last category, after every row above.
        colorIndex: categoriesWrap.childElementCount,
        uncovered: true
      });
    }

    // The color each category takes: its page's, else the palette's of its place.
    const palette = pageFieldPalette(pageColors, Math.max(pageColors.length, ...swatches.map(({ colorIndex }) => colorIndex + 1)));
    for (const { swatch, colorIndex } of swatches) {
      StyleManager.setVariable(swatch, '--preview-swatch-color', rgbToCss(palette[colorIndex]));
    }

    const stats = this._document.createElement('div');
    stats.className = 'preview-stats';
    // A subsample's open cells, said against every cell (`formatOpenCells`).
    // Kept: the column's categories the cells on no page hold come on top of the rows above (one row says them).
    stats.textContent = kept === null
      ? `Total: ${formatOpenCells(this._state.pointCount, this._state.cellIdentity?.nOriginal)} · ${formatCountOf(categoriesWrap.childElementCount, 'category', 'categories')}`
      : `Total: ${formatOpenCells(this._state.pointCount, this._state.cellIdentity?.nOriginal)} · ${formatCountOf(categoriesWrap.childElementCount - 1, 'category', 'categories')} + their ${kept} ones`;

    preview.replaceChildren(categoriesWrap, stats);
    this._updateConfirmState();
  }

  _renderIntersectionLabelInputs(rows) {
    if (!Array.isArray(rows)) {
      throw new TypeError('Intersection rows must be an array');
    }
    const pageLabels = this._droppedPages.map((page, pageIndex) => {
      const label = requireIdentifier(
        page.label.trim(),
        `Dropped page ${pageIndex} label`
      );
      return label;
    });
    this._clearIntersectionInputs();
    this._intersectionInputsLifecycle =
      new this._view.AbortController();
    try {
      renderIntersectionLabelInputs({
        listEl: this._els.intersectionList,
        rows,
        pageLabels,
        labelsByKey: this._intersectionLabels,
        onLabelsChanged: () => this._updatePreview(false),
        signal: this._intersectionInputsLifecycle.signal
      });
    } catch (error) {
      this._intersectionInputsLifecycle.abort();
      this._intersectionInputsLifecycle = null;
      throw error;
    }
  }

  _getPageLabelValidationError() {
    for (
      let pageIndex = 0;
      pageIndex < this._droppedPages.length;
      pageIndex++
    ) {
      // The one rule for a label given now, in the words the action refuses with.
      try {
        requireNewCategoryLabel(this._droppedPages[pageIndex].label);
      } catch (error) {
        if (error instanceof ActionRefused) return `Page ${pageIndex + 1}: ${error.message}`;
        throw error;
      }
    }
    return null;
  }

  _getDraftValidationError() {
    this._assertInitialized();
    if (
      !Number.isSafeInteger(this._state.pointCount)
      || this._state.pointCount < 0
    ) {
      throw new TypeError(
        'Category builder state requires a non-negative pointCount'
      );
    }
    if (this._state.pointCount === 0) {
      return openADatasetTo('create a categorical field');
    }
    if (this._droppedPages.length === 0) return INCOMPLETE_PAGES;
    if (this._preview === null) {
      return 'Category preview is unavailable';
    }
    const fieldName = this._els.fieldName.value;
    if (fieldName.length === 0) return INCOMPLETE_NAME;
    if (!Array.isArray(this._state.getFields())) {
      throw new TypeError(
        'Category builder state.getFields() must return an array'
      );
    }
    // The one field-name rule, in the words the action refuses with
    // (`requireNewName`: the writers' rule, `data/field-key.js` `validateFieldKey`).
    try {
      requireNewName(this._state, FieldSource.OBS, fieldName);
    } catch (error) {
      if (error instanceof ActionRefused) return error.message;
      throw error;
    }

    const pageLabelError = this._getPageLabelValidationError();
    if (pageLabelError !== null) return pageLabelError;
    const labels = this._droppedPages.map(page => page.label);

    const strategy = this._getOverlapStrategy();
    const overlapLabel = this._els.overlapLabel.value;
    if (overlapLabel.length > 0) {
      try {
        requireNewCategoryLabel(overlapLabel);
      } catch (error) {
        if (error instanceof ActionRefused) return `Overlap label: ${error.message}`;
        throw error;
      }
    }
    if (strategy === OverlapStrategy.OVERLAP_LABEL) {
      if (
        overlapLabel.length === 0
      ) {
        return 'Name the category of cells on several pages.';
      }
      labels.push(overlapLabel);
    }
    if (strategy === OverlapStrategy.INTERSECTIONS) {
      for (const row of this._preview.intersectionRows) {
        const label = this._intersectionLabels[row.key];
        try {
          requireNewCategoryLabel(typeof label === 'string' ? label : '');
        } catch (error) {
          if (error instanceof ActionRefused) return `The cells on ${formatIntersectionLabel(row.key, this._droppedPages.map(page => page.label))}: ${error.message}`;
          throw error;
        }
        labels.push(label);
      }
    }

    const uncoveredLabel = this._els.uncoveredLabel.value;
    if (uncoveredLabel.length > 0) {
      try {
        requireNewCategoryLabel(uncoveredLabel);
      } catch (error) {
        if (error instanceof ActionRefused) return `Label of uncovered cells: ${error.message}`;
        throw error;
      }
    }
    if (
      this._preview.uncoveredCount > 0
      && uncoveredLabel.length > 0
    ) {
      labels.push(uncoveredLabel);
    }
    if (new Set(labels).size !== labels.length) {
      return 'Two categories have the same label; give each its own.';
    }
    if (labels.length > MAX_CATEGORICAL_CATEGORIES) {
      return (
        'A field supports at most '
        + `${formatCountOf(MAX_CATEGORICAL_CATEGORIES, 'category', 'categories')}`
      );
    }
    return null;
  }

  _buildDraft() {
    const validationError = this._getDraftValidationError();
    if (validationError !== null) {
      throw new Error(validationError);
    }
    const overlapStrategy = this._getOverlapStrategy();
    const intersectionLabels = {};
    if (overlapStrategy === OverlapStrategy.INTERSECTIONS) {
      for (const row of this._preview.intersectionRows) {
        intersectionLabels[row.key] = this._intersectionLabels[row.key];
      }
    }
    return {
      key: this._els.fieldName.value,
      pages: this._droppedPages.map(page => ({
        pageId: page.pageId,
        label: page.label
      })),
      uncoveredLabel: this._els.uncoveredLabel.value,
      overlapStrategy,
      overlapLabel: this._els.overlapLabel.value,
      intersectionLabels,
      rest: this._keptField()
    };
  }

  /** The field whose category the cells on no page keep (its name), or null: they take one label. */
  _keptField() {
    const value = this._els.uncoveredKeep.value;
    return this._preview !== null && this._preview.uncoveredCount > 0 && value !== '' ? value : null;
  }

  /**
   * Offer to keep each categorical column's category for the cells on no
   * page ("Keep their cell_type category"), the choice kept while the column
   * is there; the label below then names the cells with none there.
   */
  _renderKeepOptions() {
    const { uncoveredKeep, uncoveredLabelName } = this._els;
    const previous = uncoveredKeep.value;
    const names = (this._state.obsData?.fields ?? [])
      .filter(field => field?.kind === 'category' && field._isDeleted !== true && typeof field.key === 'string')
      .map(field => field.key);
    const take = this._document.createElement('option');
    take.value = '';
    take.textContent = 'Take one label';
    const keep = names.map(name => {
      const option = this._document.createElement('option');
      option.value = name;
      option.textContent = `Keep their ${name} category`;
      return option;
    });
    uncoveredKeep.replaceChildren(take, ...keep);
    uncoveredKeep.value = names.includes(previous) ? previous : '';
    uncoveredLabelName.textContent = uncoveredKeep.value === ''
      ? 'Label for uncovered cells'
      : 'Label where it has none';
  }

  _updateConfirmState() {
    this._assertInitialized();
    const validationError = this._getDraftValidationError();
    this._els.confirmBtn.disabled = validationError !== null;
    this._els.validation.hidden = validationError === null;
    // What is still to do is a quiet hint; only a refusal is in red.
    this._els.validation.dataset.tone = INCOMPLETE.has(validationError) ? 'muted' : 'danger';
    this._els.validation.textContent =
      validationError === null ? '' : validationError;
  }

  /**
   * The draft as the action names it: pages by their names, each
   * combination of pages (intersections) by the names of its pages.
   */
  _actionParams(draft) {
    const nameOf = new Map((this._state.highlightPages ?? []).map(page => [page.id, page.name]));
    const pages = draft.pages.map(entry => ({ page: nameOf.get(entry.pageId), label: entry.label }));
    if (pages.some(entry => typeof entry.page !== 'string')) {
      throw new Error('A page of the new column was removed; add the pages again.');
    }
    const intersectionLabels = Object.entries(draft.intersectionLabels).map(([key, label]) => ({
      pages: parseIntersectionKey(key, pages.length).map(position => pages[position].page),
      label,
    }));
    return {
      key: draft.key,
      pages,
      uncovered_label: draft.uncoveredLabel,
      overlap: draft.overlapStrategy,
      overlap_label: draft.overlapLabel,
      intersection_labels: intersectionLabels,
      ...(draft.rest === null ? {} : { rest: { source: 'obs', key: draft.rest } }),
    };
  }

  _handleConfirm() {
    this._assertInitialized();
    const notifications = notices;
    const notifyId = notifications.loading('Creating the field…', { category: 'data' });
    let params;
    try {
      params = this._actionParams(this._buildDraft());
    } catch (error) {
      notifications.fail(notifyId, `Could not create the field: ${sayFailure(error)}`, failureDetails(error));
      return;
    }
    void getActions().dispatch('field.create-from-pages', params).then(
      ({ outcome }) => {
        notifications.complete(
          notifyId,
          `Created "${params.key}" (${formatCountOf(outcome.categories, 'category', 'categories')})`,
          { announce: true }
        );
        if (this._initialized) this._handleCancel();
      },
      error => {
        notifications.dismiss(notifyId);
        reportActionFailure(error, { failure: 'Could not create the field', category: 'data' });
      }
    );
  }

  _handleCancel() {
    this._assertInitialized();
    this._droppedPages = [];
    this._preview = null;
    this._previewKey = null;
    this._intersectionLabels = {};

    this._els.fieldName.value = '';
    this._els.uncoveredLabel.value = UNASSIGNED_LABEL;
    this._els.overlapLabel.value = 'Overlap';
    this._clearIntersectionInputs();
    const first = this._els.panel.querySelector(
      'input[name="overlap-strategy"][value="first"]'
    );
    if (!(first instanceof this._view.HTMLInputElement)) {
      throw new Error(
        'Category builder first-page strategy control is missing'
      );
    }
    first.checked = true;

    this._renderDroppedItems();
    this._updatePreview(true);
    this._updateConfirmState();

    // Collapse panel
    this._isOpen = false;
    this._setExpanded(false);
  }

  destroy() {
    if (!this._initialized) return;
    const unsubscribers = this._unsubscribeStateEvents;
    if (
      !Array.isArray(unsubscribers)
      || unsubscribers.length !== PREVIEW_INVALIDATING_EVENTS.length
      || unsubscribers.some(entry => typeof entry !== 'function')
    ) {
      throw new Error(
        'Category builder lost a state subscription before destruction'
      );
    }
    const lifecycle = this._lifecycle;
    const droppedItemsLifecycle = this._droppedItemsLifecycle;
    const intersectionInputsLifecycle =
      this._intersectionInputsLifecycle;
    this._resetLifecycleState();
    cleanupAll(
      [
        () => lifecycle.abort(),
        () => {
          if (droppedItemsLifecycle !== null) {
            droppedItemsLifecycle.abort();
          }
        },
        () => {
          if (intersectionInputsLifecycle !== null) {
            intersectionInputsLifecycle.abort();
          }
        },
        ...unsubscribers.map(unsubscribe => () => unsubscribe()),
        () => this._container.replaceChildren()
      ],
      'Category builder cleanup failed'
    );
    this._droppedPages = [];
    this._preview = null;
    this._previewKey = null;
    this._intersectionLabels = {};
  }
}

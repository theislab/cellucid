/**
 * @fileoverview Highlight Manager.
 *
 * Manages highlight pages, groups, and per-point highlight intensity arrays.
 *
 * @module state/managers/highlight-manager
 */

import { isUnplacedCell, unplacedCountOf } from '../../../data/unplaced-cells.js';
import { CellSet, copyCellList, isCellList, requireCellList } from '../../../data/cell-set.js';
import { BaseManager } from '../core/base-manager.js';
import { getPageColor, nextPageColor } from '../../utils/page-colors.js';
import {
  MIN_VISIBLE_ALPHA_BYTE,
  POINT_VISIBILITY_THRESHOLD,
  requirePointTransparency,
} from '../../../rendering/alpha-visibility.js';
import { isCategoricalCodes } from '../../../data/categorical-storage-contract.js';
import { formatBound, formatCountOf } from '../../../utils/format-units.js';
import { lodMembershipAdmits } from '../../../rendering/high-perf/renderer-contracts.js';
import { isHexColor } from '../../../utils/hex-color.js';
import { geneValueLabel } from '../../../data/expression-words.js';
import { categoryDisplayName } from '../../actions/targets/names.js';
import { ContractError } from '../../../utils/errors.js';

/** How many open cells a group that follows a gene knows it for (`open-cells.js`), as the group says it; nothing for one that follows none. */
const knownIn = known => (known === null ? {} : { known });

function requireFieldSource(source) {
  if (source !== 'obs' && source !== 'var') {
    throw new ContractError('highlight-field-source', 'Highlight field source must be exactly "obs" or "var".');
  }
  return source;
}

/**
 * Resolve the categorical field `(fieldIndex, source)` names in the owner's own
 * inventory. Only the legend's "highlight this category" path addresses a
 * field by index; selection gestures hold the field object of the pane they
 * landed in and go straight to `requireCategoryOfField`.
 */
function requireCategorySelection(owner, fieldIndex, categoryIndex, source) {
  requireFieldSource(source);
  if (!Number.isSafeInteger(fieldIndex) || fieldIndex < 0) {
    throw new ContractError('highlight-field-index',
      'Highlight category field index must be a non-negative safe integer.'
    );
  }
  const data = source === 'var' ? owner.varData : owner.obsData;
  if (
    data === null
    || typeof data !== 'object'
    || Array.isArray(data)
    || !Array.isArray(data.fields)
  ) {
    throw new ContractError('highlight-field-inventory',
      `Highlight category source "${source}" requires the current field inventory.`
    );
  }
  if (fieldIndex >= data.fields.length) {
    throw Object.assign(new RangeError('Highlight category field index is outside the field inventory.'), { code: 'highlight-field-index-outside' });
  }
  const field = data.fields[fieldIndex];
  return { field, categoryName: requireCategoryOfField(field, categoryIndex) };
}

/**
 * Validate one category of one categorical field object and return its name.
 *
 * @param {unknown} field
 * @param {unknown} categoryIndex
 * @returns {string|number|boolean}
 */
function requireCategoryOfField(field, categoryIndex) {
  if (
    field === null
    || typeof field !== 'object'
    || Array.isArray(field)
    || field.kind !== 'category'
  ) {
    throw new ContractError('highlight-field-categorical', 'Highlight category field must be categorical.');
  }
  if (!Array.isArray(field.categories)) {
    throw new ContractError('highlight-category-inventory', 'Highlight category field requires a category inventory.');
  }
  if (!Number.isSafeInteger(categoryIndex) || categoryIndex < 0) {
    throw new ContractError('highlight-category-index',
      'Highlight category index must be a non-negative safe integer.'
    );
  }
  if (categoryIndex >= field.categories.length) {
    throw Object.assign(new RangeError('Highlight category index is outside the category inventory.'), { code: 'highlight-category-index-outside' });
  }
  const categoryName = field.categories[categoryIndex];
  if (
    typeof categoryName !== 'string'
    && typeof categoryName !== 'boolean'
    && !(
      typeof categoryName === 'number'
      && Number.isFinite(categoryName)
    )
  ) {
    throw new ContractError('highlight-category-value',
      'Highlight category must be a string, finite number, or boolean.'
    );
  }
  return categoryName;
}

function requireCategoryFieldKey(field) {
  if (typeof field.key !== 'string' || field.key.length === 0) {
    throw new ContractError('highlight-field-key', 'Highlight category field key must be a nonempty string.');
  }
  return field.key;
}


function requireActiveHighlightGroups(owner) {
  if (!Array.isArray(owner.highlightPages)) {
    throw new ContractError('highlight-pages-inventory', 'Highlight creation requires the current page inventory.');
  }
  if (
    typeof owner.activePageId !== 'string'
    || owner.activePageId.length === 0
    || owner.activePageId !== owner.activePageId.trim()
  ) {
    throw new ContractError('highlight-active-page-id', 'Highlight creation requires an exact active page id.');
  }
  const matchingPages = owner.highlightPages.filter(
    page => (
      page !== null
      && typeof page === 'object'
      && !Array.isArray(page)
      && page.id === owner.activePageId
    )
  );
  if (matchingPages.length !== 1) {
    throw Object.assign(new RangeError(
      'Highlight creation requires exactly one matching active page.'
    ), { code: 'highlight-active-page' });
  }
  const groups = matchingPages[0].highlightedGroups;
  if (!Array.isArray(groups)) {
    throw new ContractError('highlight-groups-inventory', 'Active highlight page requires a group inventory.');
  }
  return groups;
}

function requireCreatedCellIndices(cellIndices, pointCount) {
  requireCellList(cellIndices, pointCount, 'Category highlight cell indices');
  if (cellIndices.length === 0) {
    throw Object.assign(new RangeError(
      'Category highlight requires at least one currently visible cell.'
    ), { code: 'highlight-category-no-visible-cell' });
  }
  return cellIndices;
}

/**
 * True when `cellIndex` names a cell of a dataset of `pointCount` cells.
 *
 * Highlight membership is scientific data: it decides which cells are marked,
 * counted, exported and fed to differential expression. An index that does not
 * name a cell in the current dataset is a violated invariant somewhere
 * upstream, never something to quietly leave out of the result. Every writer
 * into a highlight group already bounds its indices by `pointCount` and throws
 * (`addHighlightDirect`, `addHighlightFromCategory`, the session restore
 * decoder), so a failure here means one of those bounds was bypassed and the
 * render, the count and the export would otherwise silently disagree.
 *
 * @param {unknown} cellIndex
 * @param {number} pointCount - Cells in the current dataset.
 * @returns {boolean}
 */
function isHighlightCellIndex(cellIndex, pointCount) {
  return (
    Number.isSafeInteger(cellIndex)
    && cellIndex >= 0
    && cellIndex < pointCount
  );
}

/**
 * Report an index that does not name a cell. Always throws.
 *
 * Kept apart from the membership loops so the message — and the label the
 * caller composes for it — is built only on the failing index, never once per
 * cell of an 800k-cell selection.
 *
 * @param {unknown} cellIndex
 * @param {number} pointCount - Cells in the current dataset.
 * @param {string} label - What produced the index.
 * @returns {never}
 */
function rejectHighlightCellIndex(cellIndex, pointCount, label) {
  if (!Number.isSafeInteger(cellIndex) || cellIndex < 0) {
    throw Object.assign(new RangeError(
      `${label} must be a non-negative safe integer, received ${String(cellIndex)}.`
    ), { code: 'highlight-cell-index' });
  }
  throw Object.assign(new RangeError(
    `${label} ${cellIndex} is outside the current dataset of ${formatCountOf(pointCount, 'cell')}.`
  ), { code: 'highlight-cell-outside' });
}

/**
 * True when `value` can carry a list of highlighted cell indices: a
 * `Uint32Array`. A group holds a cell list (ascending, `requireCellList`) --
 * the category, range and direct writers below, the page combination and the
 * session decoder all produce one -- and the published highlight list is the
 * same type in first-seen order.
 *
 * @param {unknown} value
 * @returns {boolean}
 */
function isHighlightIndexList(value) {
  return value instanceof Uint32Array;
}

/**
 * The cells `0 .. length` for which `keep(cell)` holds, as a cell list: one
 * pass into a scratch list, then a right-sized copy.
 *
 * @param {number} length
 * @param {(cell: number) => boolean} keep
 * @returns {Uint32Array}
 */
function cellListWhere(length, keep) {
  const scratch = new Uint32Array(length);
  let count = 0;
  for (let cell = 0; cell < length; cell++) {
    if (keep(cell)) scratch[count++] = cell;
  }
  return scratch.slice(0, count);
}

/**
 * Upper bound on how many cells a page's enabled groups can contribute.
 *
 * The sum of the enabled groups' index-list lengths: exact when the groups are
 * disjoint, and larger than the truth by exactly the number of cells claimed by
 * more than one group. Computing it walks the **groups**, never their cells, so
 * `collectEnabledPageCells` can size its output in advance without a counting
 * pass over the selection.
 *
 * The group-shape validation lives here as well as in the collector so that a
 * malformed inventory is rejected before any membership byte is written, and a
 * failed collection therefore cannot leave a shared scratch buffer dirty.
 *
 * @param {object|null} page - Highlight page, or null for "no page".
 * @param {string} label - Page description used in thrown messages.
 * @returns {number}
 */
function enabledPageCellCapacity(page, label) {
  if (page === null || page === undefined) return 0;
  const groups = page.highlightedGroups;
  if (!Array.isArray(groups)) {
    throw new ContractError('highlight-groups-inventory', `${label} requires a group inventory.`);
  }
  let capacity = 0;
  for (let groupIndex = 0; groupIndex < groups.length; groupIndex++) {
    const group = groups[groupIndex];
    if (group === null || typeof group !== 'object' || Array.isArray(group)) {
      throw new ContractError('highlight-group-object', `${label} group ${groupIndex} must be an object.`);
    }
    if (group.enabled === false) continue;
    const indices = group.cellIndices;
    if (indices === null || indices === undefined) continue;
    if (!isHighlightIndexList(indices)) {
      throw new ContractError('highlight-group-cells',
        `${label} group "${group.id}" cellIndices must be a Uint32Array.`
      );
    }
    capacity += indices.length;
  }
  return capacity;
}

/**
 * Each page's last count, with the enabled cell lists and dataset size it
 * was counted for (`getHighlightedCellCountForPage`).
 * @type {WeakMap<object, {pointCount: number, lists: Uint32Array[], count: number}>}
 */
const pageCountCache = new WeakMap();

/** The cell lists of a page's enabled groups, in group order. */
function enabledPageCellLists(page) {
  const lists = [];
  for (const group of page.highlightedGroups) {
    if (group.enabled === false || group.cellIndices === null || group.cellIndices === undefined) continue;
    lists.push(group.cellIndices);
  }
  return lists;
}

function sameLists(left, right) {
  if (left.length !== right.length) return false;
  for (let index = 0; index < left.length; index++) {
    if (left[index] !== right[index]) return false;
  }
  return true;
}

/**
 * The one definition of "the cells of a highlight page".
 *
 * A page's cells are the union of the cell indices of its **enabled** groups,
 * deduplicated, in first-seen order. Every consumer inside this module derives
 * from this function so that the number the interface displays is by
 * construction the set the renderer paints — a page cannot be counted one way
 * and drawn another.
 *
 * `membership` doubles as the deduplication structure and as the highlight
 * intensity output: entries for the page's cells are set to 255 and every other
 * entry is left untouched, so the caller passes either the live highlight array
 * (active page) or a scratch buffer it clears afterwards (any other page).
 *
 * `cells` receives the index list itself. It is a `Uint32Array` rather than a
 * growable plain array because a selection can be the whole dataset: the caller
 * sizes it from `enabledPageCellCapacity` and this function fills a prefix of
 * it, so applying a highlight neither reallocates nor stores eight bytes for
 * every four-byte index.
 *
 * @param {object|null} page - Highlight page, or null for "no page".
 * @param {number} pointCount - Cells in the current dataset.
 * @param {Uint8Array} membership - Buffer of length `pointCount`, zeroed for
 *   every index this page could claim.
 * @param {string} label - Page description used in thrown messages.
 * @param {Uint32Array} cells - Output buffer, at least `outOffset +
 *   enabledPageCellCapacity(page)` entries long.
 * @param {number} outOffset - First entry of `cells` to write.
 * @returns {number} How many cells were written, unique and in first-seen order.
 */
function collectEnabledPageCells(
  page,
  pointCount,
  membership,
  label,
  cells,
  outOffset
) {
  if (!(membership instanceof Uint8Array) || membership.length !== pointCount) {
    // The bound proved against `pointCount` is the bound written into
    // `membership`. If they disagree, an in-bounds index would be dropped by a
    // silent out-of-range typed-array write -- the exact failure this function
    // exists to prevent.
    throw new ContractError('highlight-membership-buffer',
      `${label} membership buffer must be a Uint8Array of ${formatCountOf(pointCount, 'entry', 'entries')}.`
    );
  }
  if (!(cells instanceof Uint32Array)) {
    throw new ContractError('highlight-cell-buffer', `${label} cell buffer must be a Uint32Array.`);
  }
  if (page === null || page === undefined) return 0;
  const groups = page.highlightedGroups;
  if (!Array.isArray(groups)) {
    throw new ContractError('highlight-groups-inventory', `${label} requires a group inventory.`);
  }
  const capacity = cells.length;
  let written = outOffset;
  for (let groupIndex = 0; groupIndex < groups.length; groupIndex++) {
    const group = groups[groupIndex];
    if (group === null || typeof group !== 'object' || Array.isArray(group)) {
      throw new ContractError('highlight-group-object', `${label} group ${groupIndex} must be an object.`);
    }
    if (group.enabled === false) continue;
    const indices = group.cellIndices;
    if (indices === null || indices === undefined) continue;
    if (!isHighlightIndexList(indices)) {
      throw new ContractError('highlight-group-cells',
        `${label} group "${group.id}" cellIndices must be a Uint32Array.`
      );
    }
    for (let i = 0; i < indices.length; i++) {
      const cellIndex = indices[i];
      if (!isHighlightCellIndex(cellIndex, pointCount)) {
        rejectHighlightCellIndex(
          cellIndex,
          pointCount,
          `${label} group "${group.id}" cell index`
        );
      }
      if (membership[cellIndex] === 0) {
        if (written >= capacity) {
          // An out-of-range typed-array write is silent. Refuse instead, so a
          // group inventory that grew between sizing and collecting can never
          // paint a cell the published index list omits.
          throw Object.assign(new RangeError(
            `${label} produced more cells than its ${capacity}-entry buffer holds.`
          ), { code: 'highlight-buffer-full' });
        }
        membership[cellIndex] = 255;
        cells[written] = cellIndex;
        written++;
      }
    }
  }
  return written - outOffset;
}

/**
 * Full highlight intensity for every cell of a cell list. A list with no gap
 * (the whole dataset, a sample stored together) is one `fill`: its ends, as
 * far apart as it is long, say so. In any other each cell is written by
 * itself; looking for the runs inside a scattered list costs more than
 * the writes.
 */
function paintCellList(intensity, cells) {
  const length = cells.length;
  if (length > 0 && cells[length - 1] - cells[0] === length - 1) {
    intensity.fill(255, cells[0], cells[length - 1] + 1);
    return;
  }
  for (let i = 0; i < length; i++) intensity[cells[i]] = 255;
}

/**
 * Add a cell list to the cells painted and listed so far: each cell not
 * painted yet is listed after them, in the list's order. `cells` has room for
 * the whole list from `written` on.
 *
 * @returns {number} How many cells are listed now.
 */
function addCellList(intensity, cells, written, list) {
  let next = written;
  for (let i = 0; i < list.length; i++) {
    const cell = list[i];
    cells[next] = cell;
    next += intensity[cell] === 0 ? 1 : 0;
    intensity[cell] = 255;
  }
  return next;
}

/**
 * The exactly-sized index list for a filled prefix of a collection buffer.
 *
 * Returns the buffer itself when every entry was used — the common case, since
 * groups usually claim disjoint cells — and a right-sized copy otherwise, so no
 * published index list keeps an oversized backing store alive.
 *
 * @param {Uint32Array} cells
 * @param {number} written
 * @returns {Uint32Array}
 */
function publishedHighlightIndices(cells, written) {
  return written === cells.length ? cells : cells.slice(0, written);
}

function requireSelectionTransparency(transparency, pointCount) {
  return requirePointTransparency(
    transparency,
    pointCount,
    'Highlight selection view transparency'
  );
}

export const highlightStateMethods = {
  // --- Cell Highlighting/Selection API ---------------------------------------

  /** @this {import('../core/data-state.js').DataState} */
  _notifyHighlightChange() {
    this.emit('highlight:changed');
  },

  // --- Highlight Page Management ---

  /** @this {import('../core/data-state.js').DataState} */
  _notifyHighlightPageChange() {
    this.emit('page:changed');
  },

  /** @this {import('../core/data-state.js').DataState} */
  _getActivePage() {
    if (!this.activePageId) return null;
    return this.highlightPages.find((p) => p.id === this.activePageId) || null;
  },

  // Convenience alias: highlighted groups for the active page.
  /** @this {import('../core/data-state.js').DataState} */
  get highlightedGroups() {
    const page = this._getActivePage();
    return page ? page.highlightedGroups : [];
  },

  // Set highlighted groups for the active page.
  /** @this {import('../core/data-state.js').DataState} */
  set highlightedGroups(groups) {
    const page = this._getActivePage();
    if (page) {
      page.highlightedGroups = groups;
    }
  },

  /** @this {import('../core/data-state.js').DataState} */
  getHighlightPages() {
    return this.highlightPages;
  },

  /** @this {import('../core/data-state.js').DataState} */
  getActivePageId() {
    return this.activePageId;
  },

  /** @this {import('../core/data-state.js').DataState} */
  getActivePage() {
    return this._getActivePage();
  },

  /**
   * Membership scratch buffer for counting a page that is not the active one.
   *
   * Every entry is zero on entry and on exit; callers clear exactly the
   * indices they set, so the buffer never carries a previous page's cells.
   * @this {import('../core/data-state.js').DataState}
   * @returns {Uint8Array}
   */
  _borrowHighlightMembershipScratch() {
    if (
      !(this._highlightMembershipScratch instanceof Uint8Array)
      || this._highlightMembershipScratch.length !== this.pointCount
    ) {
      this._highlightMembershipScratch = new Uint8Array(this.pointCount);
    }
    return this._highlightMembershipScratch;
  },

  /**
   * Get the unique highlighted cell count for a page (enabled groups only).
   *
   * Used by both the Highlighted Cells UI and analysis selectors. Derived from
   * `collectEnabledPageCells`, the same function that paints the highlight
   * array, so this number is by construction the size of the set the renderer
   * draws for that page. An out-of-dataset index throws here exactly as it
   * throws during painting, instead of being counted here and dropped there.
   *
   * @this {import('../core/data-state.js').DataState}
   * @param {string} pageId - Id of an existing page; an unknown id counts zero.
   * @returns {number}
   */
  getHighlightedCellCountForPage(pageId) {
    const page = this.highlightPages.find((p) => p.id === pageId);
    if (!page) return 0;

    const label = `Highlight page "${pageId}"`;
    const capacity = enabledPageCellCapacity(page, label);
    // A page with no enabled cells counts zero without a dataset-length
    // deduplication buffer: every page starts empty, and the page list is
    // counted as soon as a dataset loads.
    if (capacity === 0) return 0;
    // The page list counts every page on each highlight and page change (a
    // color drag included), and a count is a pass over every enabled cell
    // of the page: it is kept while the page has the same enabled cell
    // lists. A list is never written in place (each change publishes a new
    // one), so the same lists are the same cells.
    const lists = enabledPageCellLists(page);
    // One enabled list is its own union: a cell list holds each of its
    // cells once (strictly ascending), so it counts its length.
    if (lists.length === 1 && isCellList(lists[0], this.pointCount)) {
      return lists[0].length;
    }
    const known = pageCountCache.get(page);
    if (known !== undefined && known.pointCount === this.pointCount && sameLists(known.lists, lists)) {
      return known.count;
    }
    const cells = new Uint32Array(capacity);
    const membership = this._borrowHighlightMembershipScratch();
    let written;
    try {
      written = collectEnabledPageCells(
        page,
        this.pointCount,
        membership,
        label,
        cells,
        0
      );
    } catch (error) {
      // The buffer holds a partial page. Retire it rather than hand a dirty
      // deduplication structure to the next count.
      this._highlightMembershipScratch = null;
      throw error;
    }
    for (let i = 0; i < written; i++) membership[cells[i]] = 0;
    pageCountCache.set(page, { pointCount: this.pointCount, lists, count: written });
    return written;
  },

  /**
   * `base` when no page is called that, else the first of `base (2)`,
   * `base (3)`, … that is free: pages are named by their names (the actions,
   * an agent, a replay), so two pages never share one.
   *
   * @this {import('../core/data-state.js').DataState}
   * @param {string} base
   * @returns {string}
   */
  freeHighlightPageName(base) {
    const taken = new Set(this.highlightPages.map(page => page.name));
    if (!taken.has(base)) return base;
    for (let suffix = 2; ; suffix++) {
      const candidate = `${base} (${suffix})`;
      if (!taken.has(candidate)) return candidate;
    }
  },

  /**
   * The name a new page gets when none is given: "Page N", N the number of
   * pages it makes, or the first larger N that is free.
   *
   * @this {import('../core/data-state.js').DataState}
   * @returns {string}
   */
  defaultHighlightPageName() {
    const taken = new Set(this.highlightPages.map(page => page.name));
    for (let number = this.highlightPages.length + 1; ; number++) {
      if (!taken.has(`Page ${number}`)) return `Page ${number}`;
    }
  },

  /** @this {import('../core/data-state.js').DataState} */
  createHighlightPage(name = null) {
    const id = `page_${++this._highlightPageIdCounter}`;
    const pageName = name || this.defaultHighlightPageName();
    const page = {
      id,
      name: pageName,
      color: nextPageColor(this.highlightPages.map(each => each.color)),
      highlightedGroups: []
    };
    this.highlightPages.push(page);

    // If this is the first page, make it active
    if (this.highlightPages.length === 1) {
      this.activePageId = id;
    }

    this._notifyHighlightPageChange();
    return page;
  },

  /** @this {import('../core/data-state.js').DataState} */
  switchToPage(pageId) {
    const page = this.highlightPages.find((p) => p.id === pageId);
    if (!page) return false;

    if (this.activePageId === pageId) return true;

    this.activePageId = pageId;
    this._recomputeHighlightArray();
    this._notifyHighlightChange();
    this._notifyHighlightPageChange();
    return true;
  },

  /** @this {import('../core/data-state.js').DataState} */
  deleteHighlightPage(pageId) {
    const idx = this.highlightPages.findIndex((p) => p.id === pageId);
    if (idx === -1) return false;

    // Don't allow deleting the last page
    if (this.highlightPages.length <= 1) return false;

    this.highlightPages.splice(idx, 1);

    // If we deleted the active page, switch to another
    if (this.activePageId === pageId) {
      this.activePageId = this.highlightPages[0].id;
      this._recomputeHighlightArray();
      this._notifyHighlightChange();
    }

    this._notifyHighlightPageChange();
    return true;
  },

  /** @this {import('../core/data-state.js').DataState} */
  renameHighlightPage(pageId, newName) {
    const page = this.highlightPages.find((p) => p.id === pageId);
    if (!page) return false;
    page.name = newName;
    this._notifyHighlightPageChange();
    return true;
  },

  /**
   * Set a persistent color for a highlight page.
   * This is used across the app (Highlighted Cells tabs + analysis UI).
   *
   * @this {import('../core/data-state.js').DataState}
   * @param {string} pageId
   * @param {string} color - Hex color (#RRGGBB)
   * @returns {boolean}
   */
  setHighlightPageColor(pageId, color) {
    const page = this.highlightPages.find((p) => p.id === pageId);
    if (!page) return false;

    const next = String(color ?? '').trim();
    if (!isHexColor(next)) {
      console.warn('[State] Invalid page color:', color);
      return false;
    }

    page.color = next;
    this._notifyHighlightPageChange();
    return true;
  },

  /**
   * Get the current color for a page (falls back to the default palette).
   * @this {import('../core/data-state.js').DataState}
   * @param {string} pageId
   * @returns {string}
   */
  getHighlightPageColor(pageId) {
    const page = this.highlightPages.find((p) => p.id === pageId);
    if (page?.color) return page.color;
    const idx = this.highlightPages.findIndex((p) => p.id === pageId);
    return getPageColor(idx >= 0 ? idx : 0);
  },

  /**
   * Combine two highlight pages using intersection or union
   * @this {import('../core/data-state.js').DataState}
   * @param {string} pageId1 - First page ID
   * @param {string} pageId2 - Second page ID
   * @param {'intersection' | 'union'} operation - The set operation to perform
   * @param {string|null} [name] - The new page's name; null names it "A ∩ B"
   *   or "A ∪ B" (made unique, `freeHighlightPageName`)
   * @returns {Object|null} The newly created page, or null if failed
   */
  combineHighlightPages(pageId1, pageId2, operation, name = null) {
    const page1 = this.highlightPages.find((p) => p.id === pageId1);
    const page2 = this.highlightPages.find((p) => p.id === pageId2);
    if (!page1 || !page2) return null;

    // Both pages are read through the one definition of a page's cells, so a
    // combination can never include a cell a source page does not render. The
    // borrowed membership bytes double as the set: no structure scales with
    // anything but the point count, which keeps a whole-dataset combination
    // exact and linear.
    const membership = this._borrowHighlightMembershipScratch();
    const label1 = `Highlight page "${page1.id}"`;
    const label2 = `Highlight page "${page2.id}"`;
    const capacity1 = enabledPageCellCapacity(page1, label1);
    const capacity2 = enabledPageCellCapacity(page2, label2);
    const collectInto = (page, label, cells, offset) => {
      try {
        return collectEnabledPageCells(
          page,
          this.pointCount,
          membership,
          label,
          cells,
          offset
        );
      } catch (error) {
        // The buffer holds a partial page. Retire it rather than hand a dirty
        // deduplication structure to the next reader.
        this._highlightMembershipScratch = null;
        throw error;
      }
    };
    const clearMarks = (cells, count) => {
      for (let i = 0; i < count; i++) membership[cells[i]] = 0;
    };

    // Each page's cells as a set, then word-wise algebra: the result is a
    // cell list (ascending), like every other group's.
    const pageCells = (page, label, capacity) => {
      const cells = new Uint32Array(capacity);
      const written = collectInto(page, label, cells, 0);
      clearMarks(cells, written);
      const set = new CellSet(this.pointCount);
      const words = set.words;
      for (let i = 0; i < written; i++) {
        words[cells[i] >>> 5] |= 1 << (cells[i] & 31);
      }
      set.size = written;
      return set;
    };
    const combined = pageCells(page1, label1, capacity1);
    const other = pageCells(page2, label2, capacity2);
    // The derived name says the operation in a word: the page's font holds no set symbol.
    let operationWord;
    if (operation === 'intersection') {
      combined.intersectWith(other);
      operationWord = 'and';
    } else {
      combined.unionWith(other);
      operationWord = 'or';
    }
    const resultIndices = combined.toUint32Array();

    // Create the new page with the given or derived name
    const newName = name ?? this.freeHighlightPageName(`${page1.name} ${operationWord} ${page2.name}`);
    const newPage = this.createHighlightPage(newName);

    // Add a single combined group if there are results
    if (resultIndices.length > 0) {
      const groupId = `highlight_${++this._highlightIdCounter}`;
      const group = {
        id: groupId,
        type: 'combined',
        label: `${operation === 'intersection' ? 'Intersection' : 'Union'} of ${page1.name} & ${page2.name}`,
        cellIndices: resultIndices,
        cellCount: resultIndices.length,
        enabled: true
      };
      newPage.highlightedGroups.push(group);
    }

    this._notifyHighlightPageChange();
    return newPage;
  },

  // Ensure at least one page exists.
  /** @this {import('../core/data-state.js').DataState} */
  ensureHighlightPage() {
    if (this.highlightPages.length === 0) {
      this.createHighlightPage('Page 1');
    }
  },

  /** @this {import('../core/data-state.js').DataState} */
  _ensureHighlightArray() {
    if (!this.highlightArray || this.highlightArray.length !== this.pointCount) {
      this.highlightArray = new Uint8Array(this.pointCount);
    }
  },

  /**
   * Repaint the highlight array from the active page's enabled groups.
   *
   * The painted set is `collectEnabledPageCells` applied to the active page —
   * the same function `getHighlightedCellCountForPage` counts — so the count
   * the interface shows for the active page equals the set published here.
   * @this {import('../core/data-state.js').DataState}
   */
  _recomputeHighlightArray() {
    this._ensureHighlightArray();
    this._invalidateHighlightCountCache(); // Invalidate cached counts
    this.highlightArray.fill(0);

    // Collect all highlighted indices as we go (avoids O(n) scan in renderer)
    const page = this._getActivePage();
    const label = 'Active highlight page';
    const capacity = enabledPageCellCapacity(page, label);
    const lists = page === null || page === undefined ? [] : enabledPageCellLists(page);
    let allHighlightedIndices;
    if (lists.length === 1 && isCellList(lists[0], this.pointCount)) {
      // One enabled cell list is the page's cells, each once and in its own
      // order (the order `collectEnabledPageCells` would publish): it is
      // painted and published as it is, never written in place.
      allHighlightedIndices = lists[0];
      paintCellList(this.highlightArray, allHighlightedIndices);
    } else {
      const cells = new Uint32Array(capacity);
      const written = collectEnabledPageCells(
        page,
        this.pointCount,
        this.highlightArray,
        label,
        cells,
        0
      );
      allHighlightedIndices = publishedHighlightIndices(cells, written);
    }

    this._highlightedCellIndices = allHighlightedIndices;
    this._pushHighlightToViewer(allHighlightedIndices);
  },

  /** @this {import('../core/data-state.js').DataState} */
  _pushHighlightToViewer(highlightedIndices = null) {
    if (this.viewer && typeof this.viewer.updateHighlight === 'function') {
      this.viewer.updateHighlight(this.highlightArray, highlightedIndices);
    }
  },

  /**
   * Cells of one category of `field` that are visible in one view.
   *
   * Keyed by the field object rather than an index into this state's own
   * inventory: a selection gesture resolves the field of the pane it landed
   * in (`getFieldForView`), which is not the focused view's field when the
   * pane is not focused.
   *
   * @this {import('../core/data-state.js').DataState}
   * @param {object} field - Categorical field metadata with loaded codes.
   * @param {number} categoryIndex - Category index to match.
   * @param {Uint8Array} viewTransparency - Exact per-view transparency array
   *   of the view the cells must be visible in.
   * @returns {Uint32Array} Cell list of the visible cells whose code is
   *   `categoryIndex`.
   */
  getCellIndicesForCategory(field, categoryIndex, viewTransparency) {
    requireCategoryOfField(field, categoryIndex);
    const codes = field.codes;
    if (
      !isCategoricalCodes(codes)
      || codes.length !== this.pointCount
    ) {
      throw new ContractError('highlight-codes-length', 'Highlight category codes must match the current point count.');
    }
    const transparency = requireSelectionTransparency(viewTransparency, this.pointCount);
    // Only cells visible in the target view (not filtered out there).
    return cellListWhere(codes.length, i => (
      codes[i] === categoryIndex
      && transparency[i] >= POINT_VISIBILITY_THRESHOLD
    ));
  },

  /**
   * Cells of a continuous `field` whose value lies in `[minVal, maxVal]` and
   * that are visible in one view. Keyed by the field object for the same
   * reason as `getCellIndicesForCategory`.
   *
   * @this {import('../core/data-state.js').DataState}
   * @param {object} field - Continuous field metadata with loaded values.
   * @param {number} minVal - Minimum value for range
   * @param {number} maxVal - Maximum value for range
   * @param {Uint8Array} viewTransparency - Exact per-view transparency array
   *   of the view the cells must be visible in.
   * @returns {Uint32Array} Cell list of the visible cells within the range.
   */
  getCellIndicesForRange(field, minVal, maxVal, viewTransparency) {
    if (
      !Number.isFinite(minVal)
      || !Number.isFinite(maxVal)
      || minVal > maxVal
    ) {
      throw Object.assign(new RangeError('Highlight range must contain ordered finite bounds.'), { code: 'highlight-range-bounds' });
    }
    if (
      field === null
      || typeof field !== 'object'
      || Array.isArray(field)
      || field.kind !== 'continuous'
    ) {
      throw new ContractError('highlight-field-continuous', 'Highlight range field must be continuous.');
    }
    const values = field.values;
    if (
      (!(values instanceof Float32Array) && !(values instanceof Float64Array))
      || values.length !== this.pointCount
    ) {
      throw new ContractError('highlight-values-length', 'Highlight continuous values must match the current point count.');
    }
    const transparency = requireSelectionTransparency(viewTransparency, this.pointCount);
    // Only cells visible in the target view (not filtered out there).
    return cellListWhere(values.length, i => {
      const v = values[i];
      return (
        !Number.isNaN(v) && v >= minVal && v <= maxVal
        && transparency[i] >= POINT_VISIBILITY_THRESHOLD
      );
    });
  },

  // Clear preview highlight (restore to only permanent highlights).
  /** @this {import('../core/data-state.js').DataState} */
  clearPreviewHighlight() {
    this._recomputeHighlightArray();
  },

  /**
   * Publish an in-progress selection on top of the active page's highlights.
   *
   * The published set is the active page's cells (`collectEnabledPageCells`,
   * the one definition) united with `cellIndices`. The caller owns the whole
   * meaning of `cellIndices`: a tool building a multi-step selection must pass
   * the combined result of its accumulated candidates and the pointer's
   * current hits, because this method has no way to tell an addition from a
   * subtraction and will union whatever it is handed.
   *
   * @this {import('../core/data-state.js').DataState}
   * @param {Uint32Array} cellIndices - Cell list of the in-progress
   *   selection (ascending; every index names a cell of the current dataset).
   */
  setPreviewHighlightFromIndices(cellIndices) {
    if (!(cellIndices instanceof Uint32Array)) {
      throw new ContractError('highlight-preview-cells',
        'Preview highlight cell indices must be a cell list (Uint32Array).'
      );
    }
    if (cellIndices.length === 0) {
      this.clearPreviewHighlight();
      return;
    }

    if (!isCellList(cellIndices, this.pointCount)) {
      throw Object.assign(new RangeError(
        `Preview highlight cell list must be ascending and inside the current dataset of ${formatCountOf(this.pointCount, 'cell')}.`
      ), { code: 'highlight-preview-order' });
    }

    this._ensureHighlightArray();
    this.highlightArray.fill(0);
    const page = this._getActivePage();
    const label = 'Active highlight page';
    const pageCapacity = enabledPageCellCapacity(page, label);
    let allHighlightedIndices;
    if (pageCapacity === 0) {
      // Nothing under the selection: its own list is the published one, never
      // written in place.
      allHighlightedIndices = cellIndices;
      paintCellList(this.highlightArray, cellIndices);
    } else {
      // The page's cells, then the preview's not among them, in one buffer.
      const cells = new Uint32Array(pageCapacity + cellIndices.length);
      const ofPage = collectEnabledPageCells(
        page,
        this.pointCount,
        this.highlightArray,
        label,
        cells,
        0
      );
      if (ofPage > pageCapacity) {
        // The same refusal the collector makes: an out-of-range typed-array
        // write is silent, and a painted cell missing from the published list
        // is exactly the disagreement this module exists to prevent.
        throw Object.assign(new RangeError(
          `Preview highlight produced more cells than its ${cells.length}-entry buffer holds.`
        ), { code: 'highlight-buffer-full' });
      }
      allHighlightedIndices = publishedHighlightIndices(
        cells,
        addCellList(this.highlightArray, cells, ofPage, cellIndices)
      );
    }
    this._highlightedCellIndices = allHighlightedIndices;
    this._invalidateHighlightCountCache();
    this._pushHighlightToViewer(allHighlightedIndices);
  },

  // Add a highlighted group from a categorical selection.
  /** @this {import('../core/data-state.js').DataState} */
  addHighlightFromCategory(fieldIndex, categoryIndex, source) {
    const { field, categoryName } = requireCategorySelection(
      this,
      fieldIndex,
      categoryIndex,
      source
    );
    const fieldKey = requireCategoryFieldKey(field);
    if (typeof this.getCellIndicesForCategory !== 'function') {
      throw new ContractError('highlight-state-method',
        'Category highlight state must expose getCellIndicesForCategory().'
      );
    }
    if (typeof this._recomputeHighlightArray !== 'function') {
      throw new ContractError('highlight-state-method',
        'Category highlight state must expose _recomputeHighlightArray().'
      );
    }
    if (typeof this._notifyHighlightChange !== 'function') {
      throw new ContractError('highlight-state-method',
        'Category highlight state must expose _notifyHighlightChange().'
      );
    }
    if (
      !Number.isSafeInteger(this.pointCount)
      || this.pointCount < 1
    ) {
      throw new ContractError('highlight-state-point-count',
        'Category highlight state requires a positive safe-integer point count.'
      );
    }
    if (
      !Number.isSafeInteger(this._highlightIdCounter)
      || this._highlightIdCounter < 0
      || this._highlightIdCounter === Number.MAX_SAFE_INTEGER
    ) {
      throw new ContractError('highlight-state-counter',
        'Category highlight state requires a current highlight id counter.'
      );
    }
    const targetGroups = requireActiveHighlightGroups(this);
    const cellIndices = requireCreatedCellIndices(
      this.getCellIndicesForCategory(
        field,
        categoryIndex,
        this.categoryTransparency
      ),
      this.pointCount
    );
    const nextIdCounter = this._highlightIdCounter + 1;
    const id = `highlight_${nextIdCounter}`;
    const group = {
      id,
      type: 'category',
      // Names as the file has them, but no white space around the sentence they make.
      label: `${fieldKey}: ${categoryDisplayName(categoryName)}`.trim(),
      enabled: true,
      fieldKey,
      fieldIndex,
      fieldSource: source,
      categoryIndex,
      categoryName,
      ...knownIn(this.cellsKnownInColumn(source === 'obs' ? field : null)),
      cellIndices,
      cellCount: cellIndices.length
    };

    targetGroups.push(group);
    this._highlightIdCounter = nextIdCounter;
    this._recomputeHighlightArray();
    this._notifyHighlightChange();
    return group;
  },

  // Add a highlighted group from a continuous range selection.
  /** @this {import('../core/data-state.js').DataState} */
  addHighlightFromRange(fieldIndex, minVal, maxVal, source = 'obs') {
    const field = source === 'var'
      ? this.varData?.fields?.[fieldIndex]
      : this.obsData?.fields?.[fieldIndex];
    if (!field || field.kind !== 'continuous') return null;

    const cellIndices = this.getCellIndicesForRange(
      field,
      minVal,
      maxVal,
      this.categoryTransparency
    );
    if (cellIndices.length === 0) return null;

    const id = `highlight_${++this._highlightIdCounter}`;
    const group = {
      id,
      type: 'range',
      // The bounds as every range bound is written (and the label a session
      // restores: `field/overlay-internals.js`), a gene's in the units of the
      // values shown ("Ins1 · log1p(norm.): 1 – 2", Data mapping › Expression
      // values).
      label: `${geneValueLabel(field.key, source === 'var' ? this.valuesShownOf(field) : null)}: ${formatBound(minVal)} – ${formatBound(maxVal)}`.trim(),
      enabled: true,
      fieldKey: field.key,
      fieldIndex,
      fieldSource: source,
      rangeMin: minVal,
      rangeMax: maxVal,
      ...knownIn(source === 'var' ? this.cellsKnownOf(field) : null),
      cellIndices,
      cellCount: cellIndices.length
    };

    // The active page's own list: the `highlightedGroups` getter answers a
    // fresh empty array when no page is active, and a group pushed there
    // would be reported as created and kept nowhere.
    requireActiveHighlightGroups(this).push(group);
    this._recomputeHighlightArray();
    this._notifyHighlightChange();
    return group;
  },

  // Add a highlight group directly with pre-computed cell indices.
  /** @this {import('../core/data-state.js').DataState} */
  addHighlightDirect(groupData) {
    if (
      groupData === null
      || typeof groupData !== 'object'
      || Array.isArray(groupData)
      || Object.keys(groupData).sort().join(',') !== 'cellIndices,label,type'
    ) {
      throw new ContractError('highlight-direct-input',
        'Direct highlight input must contain exactly cellIndices, label, and type.'
      );
    }
    if (
      groupData.type !== 'annotation'
      && groupData.type !== 'box'
      && groupData.type !== 'combined'
      && groupData.type !== 'knn'
      && groupData.type !== 'lasso'
      && groupData.type !== 'proximity'
    ) {
      throw new ContractError('highlight-direct-type', 'Direct highlight type is unsupported.');
    }
    if (
      typeof groupData.label !== 'string'
      || groupData.label.length === 0
      || groupData.label !== groupData.label.trim()
    ) {
      throw new ContractError('highlight-direct-label', 'Direct highlight label must be a nonempty trimmed string.');
    }
    requireCellList(
      groupData.cellIndices,
      this.pointCount,
      'Direct highlight cellIndices'
    );
    if (groupData.cellIndices.length === 0) {
      throw new ContractError('highlight-direct-cells-empty', 'Direct highlight cellIndices must not be empty.');
    }
    // The group owns its own storage: a copy of the caller's cell list.
    const cellIndices = copyCellList(groupData.cellIndices);
    const cellCount = cellIndices.length;

    const id = `highlight_${++this._highlightIdCounter}`;
    const group = {
      id,
      type: groupData.type,
      label: groupData.label,
      enabled: true,
      cellIndices,
      cellCount,
    };

    requireActiveHighlightGroups(this).push(group);
    this._recomputeHighlightArray();
    this._notifyHighlightChange();
    return group;
  },

  /**
   * The page `pageId` names (the active page by default), or null.
   * @this {import('../core/data-state.js').DataState}
   * @param {string|null} pageId
   * @returns {Object|null}
   */
  _highlightPageOf(pageId) {
    return this.highlightPages.find((p) => p.id === pageId) || null;
  },

  /**
   * Publish a change to the groups of `page`: the active page repaints the
   * highlight; any other page only changes what the page list counts.
   * @this {import('../core/data-state.js').DataState}
   */
  _publishHighlightPageGroups(page) {
    if (page.id === this.activePageId) {
      this._recomputeHighlightArray();
      this._notifyHighlightChange();
    } else {
      this._notifyHighlightPageChange();
    }
  },

  /**
   * Remove one group from a page (the active page by default).
   *
   * @this {import('../core/data-state.js').DataState}
   * @param {string} groupId
   * @param {string} [pageId]
   * @returns {boolean} Whether a group was removed
   */
  removeHighlightGroup(groupId, pageId = this.activePageId) {
    const page = this._highlightPageOf(pageId);
    const idx = page === null ? -1 : page.highlightedGroups.findIndex((g) => g.id === groupId);
    if (idx === -1) return false;
    // A new list: the analyses' page memberships see the change.
    page.highlightedGroups = page.highlightedGroups.filter((g) => g.id !== groupId);
    this._publishHighlightPageGroups(page);
    return true;
  },

  /**
   * Turn one group of a page (the active page by default) on or off.
   *
   * @this {import('../core/data-state.js').DataState}
   * @param {string} groupId
   * @param {boolean} enabled
   * @param {string} [pageId]
   * @returns {boolean} Whether the group was found
   */
  toggleHighlightEnabled(groupId, enabled, pageId = this.activePageId) {
    const page = this._highlightPageOf(pageId);
    const group = page === null ? undefined : page.highlightedGroups.find((g) => g.id === groupId);
    if (!group) return false;
    group.enabled = enabled;
    this._publishHighlightPageGroups(page);
    return true;
  },

  /**
   * Give one group of a page (the active page by default) other cells, in
   * its place on the page, with its id, label and on/off kept: a category or
   * range group brought up to the cells its view shows now
   * (`highlight.category` and `highlight.range` on a page that has the
   * group already, the history's Run again of a stale step). The group and
   * the page's list are new objects, so a value the history captured before
   * keeps the old cells.
   *
   * @this {import('../core/data-state.js').DataState}
   * @param {string} groupId
   * @param {Uint32Array} cellIndices - the new cells (copied; not empty)
   * @param {string} [pageId]
   * @returns {Object|null} The new group, or null when the page has no such group
   */
  replaceHighlightGroupCells(groupId, cellIndices, pageId = this.activePageId, { byRule = false } = {}) {
    requireCellList(cellIndices, this.pointCount, 'Highlight group cellIndices');
    if (cellIndices.length === 0) throw new ContractError('highlight-group-cells-empty', 'Highlight group cellIndices must not be empty.');
    const page = this._highlightPageOf(pageId);
    const old = page === null ? undefined : page.highlightedGroups.find((g) => g.id === groupId);
    if (old === undefined) return null;
    const copy = copyCellList(cellIndices);
    const group = { ...old, cellIndices: copy, cellCount: copy.length };
    if (byRule && old.known !== undefined) {
      const field = (old.fieldSource === 'var' ? this.varData : this.obsData).fields[old.fieldIndex];
      group.known = (old.fieldSource === 'var' ? this.cellsKnownOf(field) : this.cellsKnownInColumn(field)) ?? old.known;
    }
    page.highlightedGroups = page.highlightedGroups.map((g) => (g.id === groupId ? group : g));
    this._publishHighlightPageGroups(page);
    return group;
  },

  /**
   * Remove every highlight group from the active page; other pages keep
   * theirs. The Clear button of the active page's group list, and the
   * dataset-replacement paths in `dataset/publication.js` (straight after `initScene`, which
   * left one empty page), clear this.
   *
   * @this {import('../core/data-state.js').DataState}
   * @returns {number} Groups removed from the active page.
   */
  clearActivePageHighlights() {
    const page = this._getActivePage();
    if (page === null) {
      // No page inventory at all means no highlights exist; removing none of
      // them is the truthful outcome. A named-but-missing active page is a
      // violated invariant and is not treated as "nothing to do".
      if (this.highlightPages.length !== 0) {
        throw Object.assign(new RangeError(
          `Active highlight page "${this.activePageId}" was not found.`
        ), { code: 'highlight-active-page' });
      }
      return 0;
    }
    if (!Array.isArray(page.highlightedGroups)) {
      throw new ContractError('highlight-groups-inventory', 'Active highlight page requires a group inventory.');
    }
    const removed = page.highlightedGroups.length;
    page.highlightedGroups = [];
    this._recomputeHighlightArray();
    this._notifyHighlightChange();
    return removed;
  },

  /**
   * Remove every group of one page; the page stays. The active page's Clear
   * is `clearActivePageHighlights`.
   *
   * @this {import('../core/data-state.js').DataState}
   * @param {string} pageId
   * @returns {number} Groups removed, or -1 when there is no such page
   */
  clearHighlightPage(pageId) {
    if (pageId === this.activePageId) return this.clearActivePageHighlights();
    const page = this._highlightPageOf(pageId);
    if (page === null) return -1;
    const removed = page.highlightedGroups.length;
    page.highlightedGroups = [];
    this._notifyHighlightPageChange();
    return removed;
  },

  /**
   * Remove every highlight group from every page (the pages stay). The
   * notebook's `clear_highlights()` ("Clear all cell highlights in the
   * viewer") clears this.
   *
   * @this {import('../core/data-state.js').DataState}
   * @returns {number} Groups removed.
   */
  clearHighlightsOnAllPages() {
    let removed = 0;
    for (const page of this.highlightPages) {
      if (!Array.isArray(page?.highlightedGroups)) {
        throw new ContractError('highlight-groups-inventory', `Highlight page "${page?.id}" requires a group inventory.`);
      }
      removed += page.highlightedGroups.length;
      page.highlightedGroups = [];
    }
    this._recomputeHighlightArray();
    this._notifyHighlightChange();
    return removed;
  },

  /** @this {import('../core/data-state.js').DataState} */
  getHighlightedGroups() {
    return this.highlightedGroups;
  },

  /**
   * Find a highlight group that was created from a specific category.
   * @this {import('../core/data-state.js').DataState}
   * @param {number} fieldIndex - The field index
   * @param {number} categoryIndex - The category index within the field
   * @param {string} [source='obs'] - The field source ('obs' or 'var')
   * @returns {object|null} The matching highlight group, or null if not found
   */
  findHighlightGroupByCategory(fieldIndex, categoryIndex, source = 'obs') {
    return this.highlightedGroups.find(
      (g) =>
        g.type === 'category' &&
        g.fieldIndex === fieldIndex &&
        g.categoryIndex === categoryIndex &&
        g.fieldSource === source
    ) || null;
  },

  /**
   * How many highlighted cells the active view draws: not one its filters
   * hide, its embedding gives no place, or the level of detail leaves out
   * (`rendering/highlighted-cells.js` counts the same of any view). Cached.
   * @this {import('../core/data-state.js').DataState}
   * @returns {number}
   */
  getHighlightedCellCount() {
    if (!this.highlightArray) return 0;
    let highlightedIndices = this._highlightedCellIndices;
    if (!isHighlightIndexList(highlightedIndices)) {
      // Nothing published the list yet: derive it from the intensity bytes.
      const intensity = this.highlightArray;
      highlightedIndices = cellListWhere(
        intensity.length,
        i => intensity[i] >= MIN_VISIBLE_ALPHA_BYTE
      );
      this._highlightedCellIndices = highlightedIndices;
    }
    if (highlightedIndices.length === 0) {
      this._cachedHighlightCount = 0;
      this._cachedTotalHighlightCount = 0;
      this._cachedHighlightLodMembership = null;
      this._cachedHighlightPlaces = null;
      return 0;
    }

    const viewId = this.getActiveViewId();
    const dimensionLevel = this.getViewDimensionLevel(viewId);
    // A view with no layout draws no level of detail: every highlighted
    // visible cell counts.
    const lodMembership = dimensionLevel === null
      ? null
      : this.viewer.getCurrentLodMembership(viewId, dimensionLevel);
    // The view's positions, where some cell has none; null when every cell has a place.
    const places = dimensionLevel === null || unplacedCountOf(this.positionsArray, dimensionLevel) === 0
      ? null
      : this.positionsArray;

    if (
      this._cachedHighlightCount !== null &&
      this._cachedHighlightLodMembership === lodMembership &&
      this._cachedHighlightPlaces === places
    ) {
      return this._cachedHighlightCount;
    }

    let count = 0;
    for (let cursor = 0; cursor < highlightedIndices.length; cursor++) {
      const index = highlightedIndices[cursor];
      const visibleByAlpha =
        !this.categoryTransparency ||
        this.categoryTransparency[index] >=
          POINT_VISIBILITY_THRESHOLD;
      if (!visibleByAlpha || !lodMembershipAdmits(lodMembership, index)) continue;
      if (places !== null && isUnplacedCell(places, dimensionLevel, index)) continue;
      count++;
    }
    this._cachedHighlightCount = count;
    this._cachedHighlightLodMembership = lodMembership;
    this._cachedHighlightPlaces = places;
    return count;
  },

  /** @this {import('../core/data-state.js').DataState} */
  getTotalHighlightedCellCount() {
    // Returns total count of all highlighted cells, including filtered-out ones (cached)
    if (!this.highlightArray) return 0;
    if (this._cachedTotalHighlightCount !== null) return this._cachedTotalHighlightCount;
    if (!isHighlightIndexList(this._highlightedCellIndices)) {
      // Nothing published the list yet: derive it from the intensity bytes.
      const intensity = this.highlightArray;
      this._highlightedCellIndices = cellListWhere(
        intensity.length,
        i => intensity[i] >= MIN_VISIBLE_ALPHA_BYTE
      );
    }
    const count = this._highlightedCellIndices.length;
    this._cachedTotalHighlightCount = count;
    return count;
  },

  // Invalidate highlight count caches (call when highlight array or visibility changes).
  /** @this {import('../core/data-state.js').DataState} */
  _invalidateHighlightCountCache(visibleOnly = false) {
    this._cachedHighlightCount = null;
    this._cachedHighlightLodMembership = null;
    this._cachedHighlightPlaces = null;
    if (!visibleOnly) this._cachedTotalHighlightCount = null;
  },
};

export class HighlightManager extends BaseManager {
  constructor(coordinator) {
    super(coordinator);
  }
}

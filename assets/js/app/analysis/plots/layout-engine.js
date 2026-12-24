/**
 * Layout Engine for Page Analysis
 *
 * Gives each page of a multi-page comparison its color: the page selector's
 * custom color, else the palette's color of its place.
 */

import { PAGE_COLORS } from '../../utils/page-colors.js';
import { ContractError, InternalError } from '../../../utils/errors.js';

/**
 * Layout Engine class
 */
export class LayoutEngine {
  /**
   * @param {Object} options
   * @param {number} options.pageCount - Number of pages to display
   * @param {string[]} options.pageIds - Page IDs for color assignment
   * @param {string[]} [options.colorScheme] - Custom color palette
   * @param {Map} [options.customColors] - Map of pageId -> custom color
   */
  constructor(options) {
    if (
      options === null ||
      typeof options !== 'object' ||
      Array.isArray(options)
    ) {
      throw new ContractError('plot-layout-options', 'LayoutEngine options must be an object');
    }
    if (!Number.isSafeInteger(options.pageCount) || options.pageCount <= 0) {
      throw Object.assign(new RangeError('LayoutEngine pageCount must be a positive integer'), { code: 'plot-layout-page-count' });
    }
    if (
      !Array.isArray(options.pageIds) ||
      options.pageIds.length !== options.pageCount
    ) {
      throw Object.assign(new RangeError(
        'LayoutEngine pageIds length must exactly equal pageCount'
      ), { code: 'plot-layout-page-ids-count' });
    }
    if (
      options.pageIds.some(
        id => typeof id !== 'string' || id.length === 0 || id !== id.trim()
      ) ||
      new Set(options.pageIds).size !== options.pageIds.length
    ) {
      throw new ContractError('plot-layout-page-ids',
        'LayoutEngine pageIds must be unique non-empty strings'
      );
    }

    const colorScheme = options.colorScheme === undefined
      ? PAGE_COLORS
      : options.colorScheme;
    if (
      !Array.isArray(colorScheme) ||
      colorScheme.length === 0 ||
      colorScheme.some(color => typeof color !== 'string' || color.length === 0)
    ) {
      throw new ContractError('plot-layout-color-scheme',
        'LayoutEngine colorScheme must be a non-empty array of colors'
      );
    }

    const customColors = options.customColors === undefined
      ? new Map()
      : options.customColors;
    if (!(customColors instanceof Map)) {
      throw new ContractError('plot-layout-custom-colors', 'LayoutEngine customColors must be a Map');
    }
    for (const [pageId, color] of customColors) {
      if (!options.pageIds.includes(pageId)) {
        throw new InternalError('plot-layout-unknown-page',
          `LayoutEngine custom color references unknown page "${pageId}"`
        );
      }
      if (typeof color !== 'string' || color.length === 0) {
        throw new ContractError('plot-layout-custom-color',
          `LayoutEngine custom color for "${pageId}" must be a non-empty string`
        );
      }
    }

    this.pageCount = options.pageCount;
    this.pageIds = [...options.pageIds];
    this.colorScheme = [...colorScheme];
    this.customColors = new Map(customColors);

    // Map page IDs to indices for consistent coloring
    this._pageColorMap = new Map();
    this.pageIds.forEach((id, idx) => {
      this._pageColorMap.set(id, idx);
    });
  }

  /**
   * Get color for a specific page
   * @param {string|number} pageIdOrIndex - Page ID or index
   * @returns {string} Color hex code
   */
  getPageColor(pageIdOrIndex) {
    let pageId;
    let index;

    if (typeof pageIdOrIndex === 'string') {
      pageId = pageIdOrIndex;
      index = this._pageColorMap.get(pageIdOrIndex);
      if (index === undefined) {
        throw new InternalError('plot-layout-unknown-page', `LayoutEngine received unknown page "${pageIdOrIndex}"`);
      }
    } else {
      if (
        !Number.isSafeInteger(pageIdOrIndex) ||
        pageIdOrIndex < 0 ||
        pageIdOrIndex >= this.pageCount
      ) {
        throw Object.assign(new RangeError(
          `LayoutEngine page index must be between 0 and ${this.pageCount - 1}`
        ), { code: 'plot-layout-page-index' });
      }
      index = pageIdOrIndex;
      pageId = this.pageIds[index];
    }

    // Check for custom color first
    if (this.customColors.has(pageId)) {
      return this.customColors.get(pageId);
    }

    return this.colorScheme[index % this.colorScheme.length];
  }
}

/**
 * Create a new layout engine
 * @param {Object} options
 * @returns {LayoutEngine}
 */
export function createLayoutEngine(options) {
  return new LayoutEngine(options);
}

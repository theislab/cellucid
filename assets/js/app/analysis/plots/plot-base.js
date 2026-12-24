/**
 * Base Plot Class for Analysis Module
 *
 * Provides shared functionality for all plot types:
 * - Common hover label styling
 * - Page color management
 * - Global value ranges
 * - Consistent render/update pattern
 * - Standard CSV export structure
 *
 * Plot types can extend this class to reduce code duplication
 * and maintain consistent behavior across the module.
 */

import { PlotHelpers } from '../core/plugin-contract.js';
import { getPageColor } from '../../utils/page-colors.js';
import { createMinimalPlotly, getPlotlyConfig } from './plotly-loader.js';
import { pageValueAt } from '../shared/category-counts.js';
import { getPlotTheme } from '../shared/plot-theme.js';
import { geneValueLabel } from '../../../data/expression-words.js';
import { ContractError } from '../../../utils/errors.js';

/**
 * How the box under the pointer looks, in every plot. Its lines stand under
 * each other wherever it stands: left to itself, Plotly centers them or sets
 * them to the right with the side the box is on.
 */
export function hoverStyle() {
  const { hover, fontFamily, titleFontSize } = getPlotTheme();
  return { bgcolor: hover.bg, bordercolor: hover.border, align: 'left', font: { family: fontFamily, size: titleFontSize, color: hover.text } };
}

/**
 * Base class for plot type definitions
 *
 * Provides shared utilities and patterns for implementing plot types.
 * Can be used either by extending this class or by using its static methods.
 */
export class BasePlot {
  /**
   * Create a new BasePlot definition
   *
   * @param {Object} definition - Plot type definition
   * @param {string} definition.id - Unique plot type ID
   * @param {string} definition.name - Display name
   * @param {string} [definition.description] - Description
   * @param {string[]} [definition.supportedTypes] - Supported data types
   * @param {string[]} [definition.supportedLayouts] - Supported layout modes
   * @param {Object} [definition.defaultOptions] - Default option values
   * @param {Object} [definition.optionSchema] - Option schema for UI generation
   */
  constructor(definition) {
    this.id = definition.id;
    this.name = definition.name;
    this.description = definition.description || '';
    this.supportedTypes = definition.supportedTypes || ['continuous', 'categorical'];
    this.supportedLayouts = definition.supportedLayouts || ['side-by-side'];
    this.defaultOptions = definition.defaultOptions || {};
    this.optionSchema = definition.optionSchema || {};
  }

  // ===========================================================================
  // Static Utility Methods (can be used without extending)
  // ===========================================================================

  /**
   * Get color for a page
   * @param {Object|null} layoutEngine - Layout engine instance, or null for the palette owner
   * @param {string} pageId - Page ID
   * @param {number} index - Palette index when no layout engine owns page colors
   * @returns {string} Color hex string
   */
  static getPageColor(layoutEngine, pageId, index) {
    if (layoutEngine === null || layoutEngine === undefined) {
      if (!Number.isInteger(index) || index < 0) {
        throw Object.assign(new RangeError('Palette index must be a non-negative integer'), { code: 'plot-palette-index' });
      }
      return getPageColor(index);
    }
    if (typeof layoutEngine.getPageColor !== 'function') {
      throw new ContractError('plot-page-color-reader', 'Layout engine getPageColor is required');
    }
    const color = layoutEngine.getPageColor(pageId);
    if (typeof color !== 'string' || color.length === 0) {
      throw new ContractError('plot-page-color-missing', `Layout engine must own a color for page ${pageId}`);
    }
    return color;
  }

  /**
   * The color a page is drawn in: the one its data carries (`pageColor`,
   * the analysis's page selector's: as its swatch shows it), else
   * `getPageColor`'s. Pages in series (`PlotFactory.seriesOf`) carry the
   * color of their series: on a plot where each is a mark of its own (a
   * curve), each has one of the palette's.
   * @param {{pageId: string, pageColor?: string, series?: string}} pd
   * @param {Object|null} layoutEngine
   * @param {number} index
   * @returns {string}
   */
  static colorOfPage(pd, layoutEngine, index) {
    if (pd?.series !== undefined) return BasePlot.getPageColor(null, pd.pageId, index);
    if (typeof pd?.pageColor === 'string' && pd.pageColor.length > 0) return pd.pageColor;
    return BasePlot.getPageColor(layoutEngine, pd.pageId, index);
  }

  /**
   * What a page is called where each is a mark of its own: its name, and of
   * pages in series (`PlotFactory.seriesOf`) its series too.
   * @param {{pageName: string, series?: string}} pd
   * @returns {string}
   */
  static nameOfPage(pd) {
    return pd.series === undefined ? String(pd.pageName ?? '') : `${pd.pageName}, ${pd.series}`;
  }

  /**
   * Create base Plotly layout with common styling
   * @param {Object} options - Layout options
   * @returns {Object} Plotly layout object
   */
  static createLayout(options = {}) {
    return PlotHelpers.createBaseLayout({
      hoverlabel: hoverStyle(),
      ...options
    });
  }

  /**
   * Get Plotly config object
   * @returns {Object} Plotly config
   */
  static getPlotlyConfig() {
    return getPlotlyConfig();
  }

  /**
   * Load Plotly (lazy load)
   * @returns {Promise<Object>} Plotly module
   */
  static async loadPlotly() {
    return createMinimalPlotly();
  }

  /**
   * The name of the values the pages hold, as an axis, a hover and a CSV
   * name them: the variable's name, with the units of a gene's values when
   * they are not as stored ("Ins1 · log1p(norm.)") or are raw counts
   * (`geneValueLabel`, from `variableInfo.values` and `counts`: what the gene
   * was read in, `DataLayer.getDataForPages`); of one value a sample, that
   * they are means and of whose cells ("Mean Ins1 per donor":
   * `variableInfo.meanPer`, `stats/sample-means.js`).
   * @param {Object[]} pageData - Page data array
   * @returns {string}
   */
  static getValueLabel(pageData) {
    const info = pageData?.[0]?.variableInfo;
    const name = info?.name;
    if (typeof name !== 'string' || name.length === 0) {
      throw new ContractError('plot-variable-name', 'Plot pageData[0].variableInfo.name is required');
    }
    const label = geneValueLabel(name, info.values ?? null, { counts: info.counts === true });
    return info.meanPer === undefined ? label : `Mean ${label} per ${info.meanPer}`;
  }

  // ===========================================================================
  // Instance Methods (for classes that extend BasePlot)
  // ===========================================================================

  /**
   * Get page color (instance method)
   */
  getPageColor(layoutEngine, pageId, index) {
    return BasePlot.getPageColor(layoutEngine, pageId, index);
  }

  /**
   * Create layout (instance method)
   */
  createLayout(options = {}) {
    return BasePlot.createLayout(options);
  }

  /** The name of the values the pages hold (instance method, `BasePlot.getValueLabel`). */
  getValueLabel(pageData) {
    return BasePlot.getValueLabel(pageData);
  }

  /**
   * Render the plot - must be implemented by subclass
   * @param {Object[]} pageData - Array of page data objects
   * @param {Object} options - Plot options
   * @param {HTMLElement} container - Container element
   * @param {Object} layoutEngine - Layout engine instance
   * @returns {Promise<Object>} Plotly figure reference
   */
  async render(pageData, options, container, layoutEngine) {
    throw Object.assign(new Error(`${this.id}: render() must be implemented by subclass`), { code: 'plot-render-missing' });
  }

  /**
   * Export plot data as CSV - default implementation exports raw values
   * @param {Object[]} pageData - Array of page data objects
   * @param {Object} options - Plot options
   * @returns {Object} { rows, columns, metadata }
   */
  exportCSV(pageData, options) {
    const rows = [];
    const columns = ['page', 'cell_index', 'value'];

    for (const pd of pageData) {
      if (
        (!Array.isArray(pd.cellIndices) && !ArrayBuffer.isView(pd.cellIndices)) ||
        pd.cellIndices.length !== pd.values.length
      ) {
        throw new ContractError('plot-csv-cells',
          `Plot CSV requires one cell index per value for page ${pd.pageId}`
        );
      }
      for (let i = 0; i < pd.values.length; i++) {
        rows.push({
          page: pd.pageName,
          cell_index: pd.cellIndices[i],
          value: pageValueAt(pd, i)
        });
      }
    }

    return {
      rows,
      columns,
      metadata: {
        plotType: this.id,
        pageCount: pageData.length,
        exportDate: new Date().toISOString()
      }
    };
  }
}

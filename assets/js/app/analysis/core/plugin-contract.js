/**
 * Unified Plugin Contract System
 *
 * Standardizes plot plugin registration, validation, and lifecycle.
 *
 * This module provides:
 * - A common base registry class for all plugin types
 * - Runtime validation at registration time
 * - Consistent API across plugin types
 * - UI generation from option schemas
 * - Plugin discovery and introspection
 */

import { categoryCounts } from '../shared/category-counts.js';
import {
  validatePluginContract,
  validateOptionsAgainstSchema,
  mergeOptions
} from './analysis-types.js';
import { formatCompactCount } from '../../../utils/format-units.js';
import { debugWarn, debugError } from '../shared/debug-utils.js';
import { getPlotTheme } from '../shared/plot-theme.js';
import { setOwnDataProperty } from '../../../utils/exact-record.js';

/** @typedef {import('./analysis-types.js').ValidationResult} ValidationResult */

// =============================================================================
// BASE REGISTRY CLASS
// =============================================================================

/**
 * Base registry class for all plugin types
 * @template T The plugin type
 */
export class BasePluginRegistry {
   /**
   * @param {Object} options
   * @param {string} options.name - Registry name for logging
   * @param {string} options.pluginType - Plugin type for validation ('plot')
   * @param {string[]} [options.requiredMethods] - Method names that plugins must implement
   */
  constructor(options) {
    this._name = options.name || 'PluginRegistry';
    this._pluginType = options.pluginType || 'plugin';
    this._requiredMethods = options.requiredMethods || [];
    this._plugins = new Map();
    this._initialized = false;
  }

  /**
   * Initialize the registry
   */
  async init() {
    if (this._initialized) return;
    this._initialized = true;
  }

  /**
   * Register a plugin
   * @param {Object} plugin - Plugin definition
   * @returns {boolean} True if registered successfully
   */
  register(plugin) {
    // Validate plugin contract
    const validation = validatePluginContract(plugin, this._pluginType);

    if (!validation.valid) {
      debugError(this._name, 'Failed to register plugin:', validation.errors);
      return false;
    }

    if (validation.warnings.length > 0) {
      debugWarn(this._name, `Warnings for '${plugin.id}':`, validation.warnings);
    }

    // Check required methods
    for (const method of this._requiredMethods) {
      if (
        !Object.hasOwn(plugin, method) ||
        typeof plugin[method] !== 'function'
      ) {
        debugError(this._name, `Plugin '${plugin.id}' missing required method: ${method}`);
        return false;
      }
    }

    // Check for duplicate
    if (this._plugins.has(plugin.id)) {
      debugWarn(this._name, `Overwriting existing plugin: ${plugin.id}`);
    }

    // Normalize plugin
    const normalized = this._normalizePlugin(plugin);

    // Store plugin
    this._plugins.set(plugin.id, normalized);

    return true;
  }

  /**
   * Normalize a plugin definition (override in subclasses)
   * @param {Object} plugin
   * @returns {Object}
   */
  _normalizePlugin(plugin) {
    return {
      ...plugin,
      defaultOptions: (
        Object.hasOwn(plugin, 'defaultOptions') &&
        plugin.defaultOptions
      ) ? plugin.defaultOptions : {},
      optionSchema: (
        Object.hasOwn(plugin, 'optionSchema') &&
        plugin.optionSchema
      ) ? plugin.optionSchema : {},
      supportedTypes: plugin.supportedTypes
    };
  }

  /**
   * Unregister a plugin
   * @param {string} id - Plugin ID
   * @returns {boolean} True if plugin was removed
   */
  unregister(id) {
    return this._plugins.delete(id);
  }

  /**
   * Remove all registered plugins
   * @returns {number} Number of plugins removed
   */
  clear() {
    const count = this._plugins.size;
    if (count === 0) return 0;
    this._plugins.clear();
    return count;
  }

  /**
   * Get a plugin by ID
   * @param {string} id - Plugin ID
   * @returns {Object|null}
   */
  get(id) {
    return this._plugins.get(id) || null;
  }

  /**
   * Check if plugin exists
   * @param {string} id - Plugin ID
   * @returns {boolean}
   */
  has(id) {
    return this._plugins.has(id);
  }

  /**
   * Get all registered plugins
   * @returns {Object[]}
   */
  getAll() {
    return Array.from(this._plugins.values());
  }

  /**
   * Validate options for a plugin
   * @param {string} id - Plugin ID
   * @param {Object} options - Options to validate
   * @returns {ValidationResult}
   */
  validateOptions(id, options) {
    const plugin = this.get(id);
    if (!plugin) {
      return { valid: false, errors: [`Unknown plugin: ${id}`], warnings: [] };
    }

    return validateOptionsAgainstSchema(
      options,
      plugin.optionSchema,
      plugin.defaultOptions
    );
  }

  /**
   * Get merged options with defaults
   * @param {string} id - Plugin ID
   * @param {Object} options - User options
   * @returns {Object} Merged options
   */
  getOptions(id, options = {}) {
    const plugin = this.get(id);
    if (!plugin) return options;

    return mergeOptions(plugin.defaultOptions, options);
  }

  /**
   * Get registry stats
   * @returns {Object}
   */
  getStats() {
    const byType = {};
    for (const plugin of this._plugins.values()) {
      for (const type of plugin.supportedTypes) {
        const count = Object.hasOwn(byType, type)
          ? byType[type]
          : 0;
        setOwnDataProperty(byType, type, count + 1);
      }
    }

    return {
      name: this._name,
      pluginType: this._pluginType,
      count: this._plugins.size,
      byType,
      initialized: this._initialized
    };
  }
}

// =============================================================================
// SPECIALIZED REGISTRIES
// =============================================================================

/**
 * Plot Plugin Registry
 */
export class PlotPluginRegistry extends BasePluginRegistry {
  constructor() {
    super({
      name: 'PlotRegistry',
      pluginType: 'plot',
      // Every plot says what its CSV holds: each plot's table is its own.
      requiredMethods: ['render', 'exportCSV']
    });
  }

  _normalizePlugin(plugin) {
    const normalized = super._normalizePlugin(plugin);

    // Add plot-specific defaults
    normalized.supportedLayouts = (
      Object.hasOwn(plugin, 'supportedLayouts') &&
      plugin.supportedLayouts
    ) ? plugin.supportedLayouts : ['single'];

    return normalized;
  }
}

// =============================================================================
// PLOT HELPERS
// =============================================================================

/**
 * Shared utility functions for plot types
 */
const CATEGORY_NAME_TYPE_ORDER = { boolean: 0, number: 1, string: 2 };

function compareCategoryLabelsByName(left, right) {
  const leftType = typeof left;
  const rightType = typeof right;
  if (
    !Object.hasOwn(CATEGORY_NAME_TYPE_ORDER, leftType)
    || !Object.hasOwn(CATEGORY_NAME_TYPE_ORDER, rightType)
  ) {
    throw new TypeError('Category labels must be strings, numbers, or booleans');
  }
  if (leftType !== rightType) {
    return CATEGORY_NAME_TYPE_ORDER[leftType] - CATEGORY_NAME_TYPE_ORDER[rightType];
  }
  if (leftType === 'string') return left.localeCompare(right, 'en');
  return Number(left) - Number(right);
}

export const PlotHelpers = {
  /**
   * Format number for display
   * @param {number} value
   * @param {number} precision
   * @returns {string}
   */
  formatNumber(value, precision = 2) {
    if (typeof value !== 'number' || !Number.isFinite(value)) {
      return 'N/A';
    }
    if (Math.abs(value) >= 1000) return formatCompactCount(value);
    if (Number.isInteger(value)) {
      return value.toString();
    }
    return value.toFixed(precision);
  },

  /**
   * Count categorical values, in first-occurrence order (see
   * shared/category-counts.js: counted once per page-values array, shared,
   * read only).
   * @param {string[]} values
   * @returns {Map<string, number>}
   */
  countCategories(values) {
    return categoryCounts(values);
  },

  /**
   * Sort categories by count or name
   * @param {Map<string, number>} counts
   * @param {'count' | 'name' | 'none'} sortBy
   * @returns {string[]}
   */
  sortCategories(counts, sortBy = 'count') {
    const entries = Array.from(counts.entries());
    switch (sortBy) {
      case 'count':
        entries.sort((a, b) => b[1] - a[1]);
        break;
      case 'name':
        // Category labels are strings, finite numbers or booleans. Booleans
        // sort before numbers before strings; numbers sort numerically.
        entries.sort((a, b) => compareCategoryLabelsByName(a[0], b[0]));
        break;
      // 'none' - keep original order
    }
    return entries.map(e => e[0]);
  },

  /**
   * Create base Plotly layout - minimal design matching Cellucid
   * Clean, professional appearance with minimal chrome
   * @param {Object} options
   * @returns {Object}
   */
  createBaseLayout(options = {}) {
    const theme = getPlotTheme();
    return {
      autosize: true,
      margin: { l: 55, r: 20, t: 40, b: 55 },
      // The page is the surface the plot sits on, opaque: a file of the plot (`Plotly.toImage`, its download) keeps
      // it, so its text in the theme's colors stays on the theme's background wherever the file is opened.
      paper_bgcolor: theme.plotBg,
      plot_bgcolor: theme.plotBg,
      font: {
        family: theme.fontFamily,
        size: theme.fontSize,
        color: theme.text
      },
      showlegend: options.showLegend !== false,
      legend: {
        orientation: 'h',
        yanchor: 'bottom',
        y: 1.02,
        xanchor: 'center',
        x: 0.5,
        font: { size: theme.legendFontSize, color: theme.text },
        bgcolor: 'transparent',
        borderwidth: 0,
        itemsizing: 'constant'
      },
      xaxis: {
        gridcolor: theme.grid,
        gridwidth: 1,
        linecolor: theme.axisLine,
        linewidth: 1,
        tickfont: { size: theme.tickFontSize, color: theme.textMuted },
        title: { font: { size: theme.titleFontSize, color: theme.text }, standoff: 12 },
        zeroline: false,
        automargin: true
      },
      yaxis: {
        gridcolor: theme.grid,
        gridwidth: 1,
        linecolor: theme.axisLine,
        linewidth: 1,
        tickfont: { size: theme.tickFontSize, color: theme.textMuted },
        title: { font: { size: theme.titleFontSize, color: theme.text }, standoff: 12 },
        zeroline: false,
        automargin: true
      },
      ...options
    };
  }
};

// =============================================================================
// SINGLETON
// =============================================================================

let plotRegistryInstance = null;

/**
 * Get the singleton plot plugin registry.
 * @returns {PlotPluginRegistry}
 */
export function getPlotRegistry() {
  if (!plotRegistryInstance) {
    plotRegistryInstance = new PlotPluginRegistry();
  }
  return plotRegistryInstance;
}

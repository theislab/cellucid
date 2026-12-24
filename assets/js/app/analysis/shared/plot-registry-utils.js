/**
 * Centralized PlotRegistry Utility
 *
 * This module provides the SINGLE source of truth for all PlotRegistry operations.
 * All UI files should import from here instead of creating local wrappers.
 *
 * The raw plugin registry (from plugin-contract.js) names its options merge
 * getOptions(), which this module calls mergeOptions(), and has no lookup by
 * data type (getForDataType()).
 *
 * This wrapper provides consistent, user-friendly method names that match
 * what the UI code expects.
 *
 * @example
 * import { PlotRegistry } from '../shared/plot-registry-utils.js';
 *
 * // Get a specific plot type
 * const plotType = PlotRegistry.get('barplot');
 *
 * // Get all plot types for a data type
 * const continuousPlots = PlotRegistry.getForDataType('continuous');
 *
 * // Merge user options with defaults
 * const mergedOptions = PlotRegistry.mergeOptions('violinplot', userOptions);
 */

import { getPlotRegistry } from '../core/plugin-contract.js';
import { isListOfPairs, validateOptionSchema } from '../core/analysis-types.js';
import { LEGEND_DEFAULT_OPTIONS, LEGEND_POSITION_SCHEMA } from './legend-utils.js';
import { PLOT_NAME_DEFAULTS, plotNameOptions } from './plot-name-options.js';
import { setOwnDataProperty } from '../../../utils/exact-record.js';
import { ContractError } from '../../../utils/errors.js';
import { listNames, namedError, quoteName } from '../../actions/targets/names.js';

/**
 * Refuse options of a plot given by name (an action's or a session's, never a control's) that the plot does not have,
 * or a value one does not take, saying which there are: a plot reads an unknown value as some other choice and draws
 * that.
 *
 * @param {Record<string, any>} schema - The plot's `optionSchema`
 * @param {Array<{option: string, value: unknown}>} given
 * @param {string} plot - The plot as the refusal names it ("The barplot plot")
 * @param {string} [moreIn] - Where another plot of the same has what is missing here (the plot's `moreOptionsIn`): said last,
 *   as a list of this plot's options alone reads as if there were no other way
 */
export function requirePlotOptions(schema, given, plot, moreIn) {
  const elsewhere = moreIn === undefined ? '' : ` ${moreIn}`;
  for (const { option, value } of given) {
    const entry = Object.hasOwn(schema, option) ? schema[option] : undefined;
    if (entry === undefined) {
      throw namedError(RangeError, 'plot-option-unknown', `${plot} has no option ${quoteName(option)}; its options are ${listNames(Object.keys(schema))}.${elsewhere}`);
    }
    if (entry.type === 'checkbox' && typeof value !== 'boolean') throw new ContractError('plot-option-type', `The plot option "${option}" is on or off (true or false)`);
    if (entry.type === 'text' && typeof value !== 'string') throw new ContractError('plot-option-type', `The plot option "${option}" is text (empty: the plot's own)`);
    if (entry.type === 'limit' && value !== null && !Number.isFinite(value)) throw new ContractError('plot-option-type', `The plot option "${option}" is a number, or null for the plot's own`);
    if (entry.type === 'pairs' && !isListOfPairs(value)) throw new ContractError('plot-option-type', `The plot option "${option}" is a list of pairs of two group names, as [["A", "B"]]`);
    if (entry.type === 'range') {
      if (!Number.isFinite(value)) throw new ContractError('plot-option-type', `The plot option "${option}" is a number`);
      if (value < entry.min || value > entry.max) throw namedError(RangeError, 'plot-option-value-out-of-range', `The plot option ${quoteName(option)} is from ${entry.min} to ${entry.max}.`);
    }
    if (entry.type === 'select' && Array.isArray(entry.options) && !entry.options.some(choice => choice.value === value)) {
      throw namedError(RangeError, 'plot-option-choice-unknown', `The plot option ${quoteName(option)} has no choice ${JSON.stringify(value)}; its choices are ${listNames(entry.options.map(choice => String(choice.value)))}.${elsewhere}`);
    }
  }
}

/**
 * PlotRegistry wrapper with user-friendly method names
 *
 * This is the canonical implementation that all UI files should use.
 * It wraps the raw PlotPluginRegistry from plugin-contract.js.
 */
export const PlotRegistry = {
  /**
   * Get a specific plot type by ID
   * @param {string} id - Plot type ID (e.g., 'barplot', 'violinplot')
   * @returns {Object|null} Plot type definition or null
   */
  get: (id) => {
    const plugin = getPlotRegistry().get(id);
    if (!plugin) return null;
    return plugin;
  },

  /**
   * Get all registered plot types
   * @returns {Object[]} Array of all plot type definitions
   */
  getAll: () => {
    return getPlotRegistry().getAll();
  },

  /**
   * Get plot types that support a specific data type
   * @param {string} dataType - 'categorical', 'continuous', 'categorical_obs', etc.
   * @returns {Object[]} Array of compatible plot types
   */
  getForDataType: (dataType) => {
    // Normalize to 'categorical' or 'continuous'
    const normalizedType = dataType.includes('categorical') ? 'categorical' : 'continuous';

    return getPlotRegistry().getAll()
      .filter(pt =>
        pt.supportedTypes?.includes(normalizedType) ||
        pt.supportedTypes?.includes(dataType) ||
        pt.supportedTypes?.includes('any')
      )
      ;
  },

  /**
   * Merge user options with plot type defaults
   * @param {string} plotTypeId - Plot type ID
   * @param {Object} options - User-provided options
   * @returns {Object} Merged options object
   */
  mergeOptions: (plotTypeId, options = {}) => {
    return getPlotRegistry().getOptions(plotTypeId, options);
  },

  /**
   * Get visible options based on current option values
   * Filters out options that have showWhen conditions that aren't met
   * @param {string} plotTypeId - Plot type ID
   * @param {Object} currentOptions - Current option values
   * @returns {Object} Filtered option schema
   */
  getVisibleOptions: (plotTypeId, currentOptions = {}) => {
    const plotType = getPlotRegistry().get(plotTypeId);
    if (!plotType) return {};

    const optionSchema = plotType.optionSchema;
    if (
      optionSchema === null ||
      typeof optionSchema !== 'object' ||
      Array.isArray(optionSchema)
    ) {
      throw new ContractError('plot-option-schema', 'Plot option schema must be an object');
    }
    const visible = {};
    for (const [key, def] of Object.entries(optionSchema)) {
      if (
        def === null ||
        typeof def !== 'object' ||
        Array.isArray(def)
      ) {
        throw new ContractError('plot-option-definition',
          `Plot option ${key} definition must be an object`
        );
      }
      const showWhen = Object.hasOwn(def, 'showWhen')
        ? def.showWhen
        : undefined;
      // Skip options with unmet showWhen conditions
      if (
        typeof showWhen === 'function' &&
        !showWhen.call(def, currentOptions)
      ) {
        continue;
      }
      setOwnDataProperty(visible, key, def);
    }
    return visible;
  },

  /**
   * Check if a plot type exists
   * @param {string} id - Plot type ID
   * @returns {boolean}
   */
  has: (id) => getPlotRegistry().has(id),

  /**
   * Register a new plot type
   * @param {Object} plotType - Plot type definition
   * @returns {boolean} True if registered successfully
   */
  register: (plotType) => {
    if (
      plotType === null ||
      typeof plotType !== 'object' ||
      Array.isArray(plotType)
    ) {
      console.error('[PlotRegistry] Plot type must be an object');
      return false;
    }
    if (
      !Object.hasOwn(plotType, 'id') ||
      typeof plotType.id !== 'string' ||
      plotType.id.trim().length === 0 ||
      !/^[a-z][a-z0-9_-]*$/.test(plotType.id)
    ) {
      console.error('[PlotRegistry] Plot type must have a valid id');
      return false;
    }
    if (
      !Object.hasOwn(plotType, 'render') ||
      typeof plotType.render !== 'function'
    ) {
      console.error(`[PlotRegistry] Plot type '${plotType.id}' must have a render function`);
      return false;
    }

    const supportsLegend = (
      !Object.hasOwn(plotType, 'supportsLegend') ||
      plotType.supportsLegend !== false
    );
    const plotDefaultOptions = Object.hasOwn(plotType, 'defaultOptions')
      ? plotType.defaultOptions
      : undefined;
    const plotOptionSchema = Object.hasOwn(plotType, 'optionSchema')
      ? plotType.optionSchema
      : undefined;
    if (
      plotDefaultOptions !== undefined &&
      (
        plotDefaultOptions === null ||
        typeof plotDefaultOptions !== 'object' ||
        Array.isArray(plotDefaultOptions)
      )
    ) {
      console.error(
        `[PlotRegistry] Plot type '${plotType.id}' default options must be an object`
      );
      return false;
    }
    if (plotOptionSchema !== undefined) {
      const schemaErrors = validateOptionSchema(plotOptionSchema);
      if (schemaErrors.length > 0) {
        console.error(
          `[PlotRegistry] Plot type '${plotType.id}' has an invalid option schema:`,
          schemaErrors
        );
        return false;
      }
    }

    // Every plot takes a title, and the names and the ends its axes let a person write.
    const nameSchema = plotNameOptions(plotType.axes);
    const defaultOptions = {
      ...(supportsLegend ? LEGEND_DEFAULT_OPTIONS : {}),
      ...plotDefaultOptions,
      ...Object.fromEntries(Object.keys(nameSchema).map(key => [key, PLOT_NAME_DEFAULTS[key]])),
    };
    const optionSchema = {
      ...(supportsLegend ? { legendPosition: LEGEND_POSITION_SCHEMA } : {}),
      ...plotOptionSchema,
      ...nameSchema,
    };

    if (
      !Object.hasOwn(plotType, 'supportedTypes') ||
      !Array.isArray(plotType.supportedTypes) ||
      plotType.supportedTypes.length === 0
    ) {
      console.error(`[PlotRegistry] Plot type '${plotType.id}' must declare supportedTypes`);
      return false;
    }

    // The registered plot keeps every member its definition declares (its
    // flags, such as `fitTickLabels`, and the helpers its methods reach
    // through `this`, such as the volcano's `getSummary`), with the
    // normalized fields over them.
    const plugin = {
      ...plotType,
      name: (
        Object.hasOwn(plotType, 'name') &&
        plotType.name
      ) ? plotType.name : plotType.id,
      description: (
        Object.hasOwn(plotType, 'description') &&
        plotType.description
      ) ? plotType.description : '',
      supportedLayouts: (
        Object.hasOwn(plotType, 'supportedLayouts') &&
        plotType.supportedLayouts
      ) ? plotType.supportedLayouts : ['side-by-side', 'grouped'],
      defaultOptions,
      optionSchema
    };

    return getPlotRegistry().register(plugin);
  },

  /**
   * Unregister a plot type
   * @param {string} id - Plot type ID
   * @returns {boolean} True if unregistered successfully
   */
  unregister: (id) => getPlotRegistry().unregister(id),

  /**
   * Clear all registered plot types
   */
  clear: () => getPlotRegistry().clear(),

  /**
   * Validate options for a plot type
   * @param {string} id - Plot type ID
   * @param {Object} options - Options to validate
   * @returns {Object} Validation result { valid: boolean, errors: string[], warnings: string[] }
   */
  validateOptions: (id, options) => {
    return getPlotRegistry().validateOptions(id, options);
  },

  /**
   * Get registry statistics
   * @returns {Object} Stats about registered plot types
   */
  getStats: () => {
    const all = getPlotRegistry().getAll();
    const byType = {};

    for (const plugin of all) {
      for (const type of (plugin.supportedTypes || [])) {
        const count = Object.hasOwn(byType, type)
          ? byType[type]
          : 0;
        setOwnDataProperty(byType, type, count + 1);
      }
    }

    return {
      total: all.length,
      byType,
      ids: all.map(p => p.id)
    };
  }
};

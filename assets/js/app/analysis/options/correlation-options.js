/**
 * @fileoverview The options of Correlation.
 *
 * Context (`CorrelationAnalysisUI._getOptionsContext`):
 *   variableExists(type, key)   whether the dataset has the variable
 *   createVariableControl(entry, value, onChange, onNaming)  the X / Y picker
 *   categoricalFields           [{key}] (Color by)
 *
 * Display options (re-drawn without reading again): colorBy.
 *
 * @module analysis/options/correlation-options
 */

import { WHOLE_SCOPE_CHOICES, cellsOption } from './cells-option.js';
import { defineOptions } from './option-schema.js';

export const CORRELATION_OPTIONS = defineOptions({
  id: 'correlation',
  groups: [
    { id: 'cells', title: 'Cells', tip: 'correlation-cells' },
    { id: 'test', title: 'Test', tip: 'correlation-method' },
    { id: 'display', title: 'Display', tip: 'analysis-correlation' },
  ],
  options: [
    {
      key: 'variableX', kind: 'variable', label: 'X axis', tip: 'analysis-correlation', group: 'essentials',
      types: ['continuous_obs', 'gene_expression'], default: null,
    },
    {
      key: 'variableY', kind: 'variable', label: 'Y axis', tip: 'analysis-correlation', group: 'essentials',
      types: ['continuous_obs', 'gene_expression'], default: null,
    },
    // Of the pages compared, every cell or the visible ones.
    cellsOption({ tip: 'correlation-cells', group: 'cells', choices: () => WHOLE_SCOPE_CHOICES }),
    {
      key: 'method', kind: 'segmented', label: 'Method', tip: 'correlation-method', group: 'test',
      default: 'pearson',
      choices: [
        { value: 'pearson', label: 'Pearson' },
        { value: 'spearman', label: 'Spearman' },
      ],
    },
    {
      key: 'colorBy', kind: 'select', names: 'obs', label: 'Color by', tip: 'analysis-correlation', group: 'display',
      default: '',
      defaultText: 'Page',
      choices: context => [
        { value: '', label: 'Page' },
        ...(context?.categoricalFields ?? []).map(field => ({ value: field.key, label: field.key })),
      ],
    },
  ],
});

/**
 * The genes among the axes (`ANALYSIS_MODES` `chosen`), each once: of the
 * mapped matrix, or features of another modality (`prot:CD3`).
 * @param {{variableX?: {type: string, key: string}|null, variableY?: {type: string, key: string}|null}|null|undefined} options
 * @returns {string[]}
 */
export function correlationGenes(options) {
  return [...new Set([options?.variableX, options?.variableY].flatMap(variable => (variable?.type === 'gene_expression' ? [variable.key] : [])))];
}

/** In which values a run reads its genes (`ANALYSIS_MODES` `values`): as shown, or none when both axes are columns of the cells. */
export const correlationValues = options => (correlationGenes(options).length > 0 ? 'shown' : null);

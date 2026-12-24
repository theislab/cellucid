/**
 * Analysis Utilities - Common functions for Analysis UI components
 *
 * Centralizes shared patterns to ensure DRY code:
 * - Page requirements validation
 * - CSV export utilities
 * - Form value extraction
 * - Statistics calculation helpers
 *
 * @module shared/analysis-utils
 */

import { downloadBlob } from '../../utils/download.js';
import { toCSVCell } from '../operations/csv-export.js';
import { formatCountOf } from '../../../utils/format-units.js';

// =============================================================================
// PAGE REQUIREMENTS VALIDATION
// =============================================================================

/**
 * Requirements definition for an analysis type
 * @typedef {Object} AnalysisRequirements
 * @property {number} [minPages=1] - Minimum number of pages required
 * @property {number} [maxPages] - Maximum number of pages allowed (null = unlimited)
 * @property {string} [description] - Human-readable requirement description
 * @property {boolean} [geneExpression] - Whether the mode needs gene expression data
 */

/**
 * Validation result
 * @typedef {Object} ValidationResult
 * @property {boolean} valid - Whether validation passed
 * @property {string} [error] - Error message if invalid
 */

/**
 * Validate page requirements for an analysis type
 *
 * @param {string[]} pageIds - Selected page IDs
 * @param {AnalysisRequirements} requirements - Requirements definition
 * @returns {ValidationResult}
 *
 * @example
 * const result = validatePageRequirements(selectedPages, { minPages: 2, maxPages: 2 });
 * if (!result.valid) {
 *   showError(result.error);
 * }
 */
export function validatePageRequirements(pageIds, requirements) {
  const count = pageIds?.length || 0;
  const { minPages = 1, maxPages } = requirements || {};

  if (minPages && count < minPages) {
    const msg = maxPages === minPages
      ? `Requires exactly ${minPages} page(s). Currently ${count} selected.`
      : `Requires at least ${minPages} page(s). Currently ${count} selected.`;
    return { valid: false, error: msg };
  }

  if (maxPages && count > maxPages) {
    const msg = maxPages === minPages
      ? `Requires exactly ${maxPages} page(s). Currently ${count} selected.`
      : `Requires at most ${maxPages} page(s). Currently ${count} selected.`;
    return { valid: false, error: msg };
  }

  return { valid: true };
}

/**
 * Get human-readable requirement text
 *
 * @param {AnalysisRequirements} requirements
 * @returns {string}
 */
export function getRequirementText(requirements) {
  const { minPages = 1, maxPages, description } = requirements || {};

  if (description) return description;

  if (minPages === maxPages) {
    return `Select exactly ${minPages} page(s)`;
  } else if (maxPages) {
    return `Select ${minPages}-${maxPages} page(s)`;
  } else if (minPages > 1) {
    return `Select at least ${formatCountOf(minPages, 'page')}`;
  } else {
    return `Select at least 1 page`;
  }
}

// =============================================================================
// CSV EXPORT UTILITIES
// =============================================================================

/**
 * Download a CSV file.
 *
 * @param {string|Blob} csv - CSV text, or the file the CSV writer built
 *   (operations/csv-export.js)
 * @param {string} filename - Filename without extension
 */
export function downloadCSV(csv, filename) {
  const blob = csv instanceof Blob ? csv : new Blob([csv], { type: 'text/csv' });
  downloadBlob(blob, `${filename}.csv`);
}

/**
 * What a correlation's coefficient is called wherever it is shown: a
 * Spearman coefficient is of ranks, and reads as another number than a
 * Pearson one.
 *
 * @param {string} method - 'pearson' or 'spearman'
 */
export const coefficientName = method => `${method === 'spearman' ? 'Spearman' : 'Pearson'} r`;

/**
 * Convert correlation results to CSV: each axis's variable by type and key,
 * and its label, what its values are as read (`x_label`, `y_label`: a gene's
 * with its units when not as stored, "Ins1 · log1p(norm.)", `geneValueLabel`)
 *
 * @param {Object[]} results - Array of per-page correlation results
 * @param {Object} [metadata] - Optional metadata { method, variableX, variableY }
 * @returns {string} CSV content
 */
export function correlationResultsToCSV(results, metadata = {}) {
  const method = metadata.method || '';
  const x = metadata.variableX || metadata.varX || null;
  const y = metadata.variableY || metadata.varY || null;

  const header = 'page,method,x_type,x_key,x_label,y_type,y_key,y_label,r,r_squared,p_value,n';
  const rows = [header];

  for (const r of results || []) {
    const page = r?.pageName || '';
    const rVal = typeof r?.r === 'number' && Number.isFinite(r.r) ? r.r : null;
    const rSquaredVal =
      typeof r?.rSquared === 'number' && Number.isFinite(r.rSquared)
        ? r.rSquared
        : (typeof r?.r === 'number' && Number.isFinite(r.r) ? r.r * r.r : null);
    const pVal = typeof r?.pValue === 'number' && Number.isFinite(r.pValue) ? r.pValue : null;
    const nVal =
      typeof r?.n === 'number'
        ? r.n
        : (Array.isArray(r?.xValues) ? r.xValues.length : null);

    rows.push([
      toCSVCell(page),
      toCSVCell(method),
      toCSVCell(x?.type || ''),
      toCSVCell(x?.key || ''),
      toCSVCell(r?.xLabel ?? ''),
      toCSVCell(y?.type || ''),
      toCSVCell(y?.key || ''),
      toCSVCell(r?.yLabel ?? ''),
      toCSVCell(rVal),
      toCSVCell(rSquaredVal),
      toCSVCell(pVal),
      toCSVCell(nVal)
    ].join(','));
  }

  return rows.join('\n');
}

// =============================================================================
// FORM VALUE EXTRACTION
// =============================================================================


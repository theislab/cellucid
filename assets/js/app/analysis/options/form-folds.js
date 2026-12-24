/**
 * @fileoverview What of an analysis's options form is open: "More options",
 * and the option groups in it. It is how a person arranges the page, no
 * setting of the analysis: the `layout` state domain holds it, for the rows
 * of the panel beside the open row and for a window in its place
 * (`state/domains/layout.js`), and the forms read and set it
 * (`BaseAnalysisUI.getFolds`, `setFolds`). A form folded whole, as every
 * form opens, is null everywhere.
 *
 * Pure (importable in Node).
 *
 * @module analysis/options/form-folds
 */

import { ContractError } from '../../../utils/errors.js';
import { requireExactKeys } from '../../../utils/exact-record.js';

/**
 * @typedef {Object} FormFolds
 * @property {boolean} more - Whether "More options" is open
 * @property {string[]} groups - The option groups open inside it, by id
 */

/**
 * Refuse what is no `FormFolds`.
 *
 * @param {unknown} folds
 * @param {string} label - What holds them, for the message
 */
export function requireFolds(folds, label) {
  requireExactKeys(folds, ['groups', 'more'], label);
  const { more, groups } = /** @type {FormFolds} */ (folds);
  if (typeof more !== 'boolean' || !Array.isArray(groups) || groups.some(id => typeof id !== 'string')) {
    throw new ContractError('analysis-form-folds', `${label} must be { more: boolean, groups: string[] }`);
  }
}

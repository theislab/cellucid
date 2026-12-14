/**
 * @fileoverview The Analysis accordion's sections with Compute's rows in
 * them, made once: the analyses, then one row a method family that has a
 * method, then the list of what was computed (`analysis/options/analysis-rows.js`).
 * The page draws these sections (`main.js`) and `analysis.open` names their
 * rows (`app/actions/definitions/analysis.js`): one constant serves both, so
 * a family that gains its first method is a row that is drawn, opened,
 * recorded and restored with no list of its own.
 *
 * Pure: importable in Node, where the action catalog is built.
 *
 * @module app/compute/rows
 */

import { analysisRows } from '../analysis/options/analysis-rows.js';
import { COMPUTED_TIP } from './methods/define-method.js';
import { familiesWithMethods } from './methods/index.js';

/** The id of the row that lists what was computed. */
export const COMPUTED_ROW = 'computed';

export const ACCORDION_SECTIONS = analysisRows({
  families: familiesWithMethods().map(({ id, title, stepName, tip }) => ({ id, title, stepName, tip })),
  computedTip: COMPUTED_TIP,
});

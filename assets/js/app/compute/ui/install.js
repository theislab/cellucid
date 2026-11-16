/**
 * @fileoverview Compute's rows in the Analysis panel: what draws each of
 * them, registered with the accordion (`ComparisonModule.registerRowRenderer`).
 * One row a method family that has a method (`family-row.js`), then the
 * Computed row (`computed-list.js`), whose header says how many results
 * there are.
 *
 * @module app/compute/ui/install
 */

import { familiesWithMethods } from '../methods/index.js';
import { COMPUTED_ROW } from '../rows.js';
import { createComputedList } from './computed-list.js';
import { createFamilyRow } from './family-row.js';

/**
 * @param {object} options
 * @param {any} options.comparisonModule - The Analysis panel's module (`analysis/comparison-module.js`)
 * @param {any} options.compute - Compute's handle (`../actions.js` `installCompute`)
 * @param {{subscribe: Function}} options.computed - The computed data
 * @param {any} options.state
 * @param {{dispatch: Function}} options.actions
 * @param {() => (any|null)} options.getHistory
 * @returns {() => void} Takes the rows' renderers away
 */
export function installComputeRows({ comparisonModule, compute, computed, state, actions, getHistory }) {
  const removers = familiesWithMethods().map(family => comparisonModule.registerRowRenderer(family.id, createFamilyRow({
    family, compute, actions, state, computed, getDataLayer: () => comparisonModule.dataLayer, getHistory,
  })));
  removers.push(comparisonModule.registerRowRenderer(COMPUTED_ROW, createComputedList({ compute, actions, computed, getHistory })));
  // The header counts the results whether the row is open or not; it says no number while there is none.
  const count = () => {
    const results = compute.results().length;
    comparisonModule.setRowCount(COMPUTED_ROW, results === 0 ? null : results);
  };
  removers.push(computed.subscribe(count));
  count();
  return () => {
    for (const remove of removers) remove();
  };
}

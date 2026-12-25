/**
 * @fileoverview Compute's rows in the Analysis panel: what draws each of
 * them, registered with the accordion (`ComparisonModule.registerRowRenderer`).
 * One row a method family that has a method (`family-row.js`), then the
 * Computed row (`computed-list.js`), whose header says how many results
 * there are. The family rows shown are listed in `family-rows.js`, for what
 * opens one of them.
 *
 * @module app/compute/ui/install
 */

import { familiesWithMethods } from '../methods/index.js';
import { COMPUTED_ROW } from '../rows.js';
import { createComputedList } from './computed-list.js';
import { createFamilyRow } from './family-row.js';
import { familyRows } from './family-rows.js';

/**
 * @param {object} options
 * @param {any} options.comparisonModule - The Analysis panel's module (`analysis/comparison-module.js`)
 * @param {any} options.viewer - The plot: a form's cell is picked on it and marked, and a result's root marked
 * @param {() => any} options.getAdapter - The adapter of the dataset shown
 * @param {any} options.compute - Compute's handle (`../actions.js` `installCompute`)
 * @param {{subscribe: Function, onLastingChange: Function, value: Function}} options.computed - The computed data
 * @param {any} options.state
 * @param {{dispatch: Function}} options.actions
 * @param {() => (any|null)} options.getHistory
 * @param {() => void} options.refreshView - The page's surfaces of the view in focus drawn again: a row's drawing
 *   tool recolors the view as a step's restore does
 * @returns {() => void} Takes the rows' renderers away
 */
export function installComputeRows({ comparisonModule, compute, computed, state, actions, getHistory, viewer, getAdapter, refreshView }) {
  const removers = familiesWithMethods().map(family => {
    const row = createFamilyRow({ family, compute, actions, state, computed, getDataLayer: () => comparisonModule.dataLayer, getHistory, viewer, getAdapter, refreshView });
    familyRows.set(family.id, { family, row });
    const unregister = comparisonModule.registerRowRenderer(family.id, row);
    return () => {
      unregister();
      familyRows.delete(family.id);
    };
  });
  removers.push(comparisonModule.registerRowRenderer(COMPUTED_ROW, createComputedList({ compute, actions, computed, getHistory, viewer, state })));
  // The header counts the results whether the row is open or not.
  removers.push(computed.subscribe(comparisonModule.provideRowCount(COMPUTED_ROW, () => computed.value().results.length)));
  return () => {
    for (const remove of removers) remove();
  };
}

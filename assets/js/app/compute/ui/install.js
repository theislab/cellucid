/**
 * @fileoverview Compute's rows in the Analysis panel: what draws each of
 * them, registered with the accordion (`ComparisonModule.registerRowRenderer`).
 * One row a method family that has a method (`family-row.js`), then the
 * Computed row (`computed-list.js`), whose header says how many results
 * there are. `focusComputeMethod` shows one method's form in its row and
 * puts the keyboard on its Run (the empty view's Compute one).
 *
 * @module app/compute/ui/install
 */

import { familiesWithMethods } from '../methods/index.js';
import { COMPUTED_ROW } from '../rows.js';
import { createComputedList } from './computed-list.js';
import { createFamilyRow } from './family-row.js';

/** The family rows of the page, by family id, while they are installed. */
const familyRows = new Map();

/**
 * Show the method `methodId`'s form in its family's row and focus its Run:
 * now when the row is open, else when it next opens (open it with
 * `analysis.open`). Page chrome: nothing is recorded.
 *
 * @param {string} methodId
 */
export function focusComputeMethod(methodId) {
  const row = [...familyRows.entries()].find(([, entry]) => entry.family.methods.some(method => method.id === methodId))?.[1];
  if (row === undefined) throw new RangeError(`No row of Compute offers the method ${methodId}.`);
  row.row.focusMethod(methodId);
}

/**
 * @param {object} options
 * @param {any} options.comparisonModule - The Analysis panel's module (`analysis/comparison-module.js`)
 * @param {any} options.viewer - The plot: a form's cell is picked on it and marked, and a result's root marked
 * @param {() => any} options.getAdapter - The adapter of the dataset shown
 * @param {any} options.compute - Compute's handle (`../actions.js` `installCompute`)
 * @param {{subscribe: Function, value: Function}} options.computed - The computed data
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

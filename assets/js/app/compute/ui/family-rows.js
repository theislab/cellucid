/**
 * @fileoverview The family rows of Compute the page shows (`install.js` puts
 * them here) and what puts the keyboard on one method's Run (the empty
 * view's Make a UMAP, a tissue's Arrange sections). It draws nothing, so
 * what asks for a row at the page's start does not load the rows' code.
 *
 * @module app/compute/ui/family-rows
 */

/** The family rows of the page, by family id, while they are installed. */
export const familyRows = new Map();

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

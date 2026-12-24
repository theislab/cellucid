/**
 * @fileoverview The selection tools' names: one list every surface says them
 * from (the Tool buttons in `index.html`, the selection bar, the notices, the
 * Selection (i), the groups a tool makes and the docs).
 *
 * A name says what the tool selects in plain words; the technical term it
 * stands for (`term`) is said once, in the Selection (i), beside the name.
 * `tests/ui-place-names-contract.test.mjs` holds the Tool buttons to it.
 *
 * @module words/selection-tool-names
 */

/**
 * @typedef {Object} SelectionToolName
 * @property {string} name - the tool's name on its button and everywhere else
 * @property {string|null} term - the technical term, for the (i) alone
 */

/** @type {Readonly<Record<'annotation'|'knn'|'proximity'|'lasso'|'box', Readonly<SelectionToolName>>>} */
export const SELECTION_TOOLS = Object.freeze({
  annotation: Object.freeze({ name: 'Same category', term: 'annotation' }),
  knn: Object.freeze({ name: 'Neighbors', term: 'KNN, the k-nearest-neighbor graph' }),
  proximity: Object.freeze({ name: 'Within radius', term: 'proximity' }),
  lasso: Object.freeze({ name: 'Lasso', term: null }),
  box: Object.freeze({ name: 'Box', term: null }),
});

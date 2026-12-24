/**
 * @fileoverview What the interface calls the parts of the data a person
 * chooses among: a variable by its type, the cells a run is of, the pages
 * compared. A menu, a form, a step's sentence and an accessible name say
 * them alike; `tests/ui-place-names-contract.test.mjs` holds the labels in
 * `index.html` to them. Where a sentence says which column of an AnnData is
 * meant, it says `obs`, the file's own word.
 *
 * @module words/data-names
 */

/** One variable of each type, inside a sentence ("Choose a numeric field"). */
export const VARIABLE_TYPE_WORDS = Object.freeze({
  categorical_obs: 'categorical field', continuous_obs: 'numeric field', gene_expression: 'gene',
});

/** The menu of the variables of each type, as its label. */
export const VARIABLE_TYPE_LABELS = Object.freeze({
  categorical_obs: 'Categorical fields', continuous_obs: 'Numeric fields', gene_expression: 'Gene expression',
});

/** The choice of every cell read: those a subsampled opening left out are not among them. */
export const ALL_OPEN_CELLS = 'All open cells';

/** The choice of the cells the view in focus shows. */
export const VISIBLE_CELLS = 'Visible cells';

/** The highlight pages an analysis compares. */
export const PAGES = 'Pages';

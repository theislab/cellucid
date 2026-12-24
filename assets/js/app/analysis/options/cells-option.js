/**
 * @fileoverview "Cells": which cells an analysis is of, the one such option
 * of every analysis that has one, its choices, and what it reads.
 *
 * It starts on Automatic: the cells the view shows while it hides any, else
 * every open cell. A page, or the categories Within offers, is its cells by
 * the same rule: those the view shows while it hides any. The form says how
 * many those are above Run and hands its run the choice with nothing left
 * open (`shared/cells-taken.js`, `base/form-based-analysis.js`), so an
 * analysis that declares this option has that with nothing to add.
 *
 * Context: `cellPages` `[{id, name}]`, the highlight pages it offers, where
 * they are not `pages`, those the analysis's other options do.
 *
 * @module analysis/options/cells-option
 */

import { ALL_OPEN_CELLS, VISIBLE_CELLS } from '../../../words/data-names.js';
import { AMONG_OF_NAMED, AUTOMATIC_CELLS_TEXT, CELL_SCOPE_MEANS } from './option-schema.js';
import { AUTOMATIC_CELLS, cellScopeParts } from '../shared/cell-scope.js';

/**
 * The option of an analysis that says which cells it is of
 * (`option-schema.js` `scope`), where it applies to these options (a gene
 * score by pages is of its pages); null where none does.
 *
 * @param {{entries: ReadonlyArray<object>}} schema - The analysis's options (`analysis-modes.js` `options`)
 * @param {object} options
 */
export function scopeOptionOf(schema, options) {
  const entry = schema.entries.find(each => each.scope === true);
  return entry !== undefined && (entry.when === undefined || entry.when(options) === true) ? entry : null;
}

/**
 * Whether an analysis with these options is of the cells the view in focus
 * shows, all of them or those of a page or of categories: a change of those
 * cells is a change of its input. Options as a run takes them
 * (`base/form-based-analysis.js` `_optionsTaken`): a choice that leaves it
 * to what the view hides says neither.
 *
 * @param {Parameters<typeof scopeOptionOf>[0]} schema
 * @param {object} options
 * @returns {boolean}
 */
export function takesVisibleCells(schema, options) {
  const entry = scopeOptionOf(schema, options);
  return entry !== null && cellScopeParts(options[entry.key]).among === 'visible';
}

/** The choices of the whole dataset: what the view shows while it hides cells (Automatic), every cell, the visible ones. */
export const WHOLE_SCOPE_CHOICES = Object.freeze([
  Object.freeze({ value: AUTOMATIC_CELLS, label: 'Automatic' }),
  Object.freeze({ value: 'all', label: ALL_OPEN_CELLS }),
  Object.freeze({ value: 'visible', label: VISIBLE_CELLS }),
]);

/** Choices of "Cells": those of the whole dataset, or a page's. */
export function cellScopeChoices(context) {
  return [...WHOLE_SCOPE_CHOICES, ...(context?.cellPages ?? context?.pages ?? []).map(page => ({ value: `page:${page.id}`, label: page.name }))];
}

/**
 * `choices` with the one the form holds, where it says which cells of a page
 * or of categories it takes, as a step does (`shared/cell-scope.js`
 * `cellScopeParts`): a form set to what a step took shows that and runs it.
 */
function withHeld(choices, held) {
  const { named, among } = cellScopeParts(held);
  const at = named === null || among === null ? -1 : choices.findIndex(choice => choice.value === named);
  if (at < 0) return choices;
  const choice = { value: held, label: `${choices[at].label}${AMONG_OF_NAMED[among]}` };
  return [...choices.slice(0, at + 1), choice, ...choices.slice(at + 1)];
}

/**
 * "Cells": which cells an analysis is of, the one such option of every
 * analysis that has one (Differential expression's, within which two groups
 * are compared, is `Within` and offers a field's categories too).
 *
 * @param {{tip: string, group: string, when?: Function, key?: string, label?: string, means?: string, choices?: Function}} of -
 *   Where it stands in its form, and what it says otherwise there
 */
export function cellsOption({ choices = cellScopeChoices, ...of }) {
  const entry = {
    key: 'cells', kind: 'select', label: 'Cells', scope: true,
    means: CELL_SCOPE_MEANS,
    default: AUTOMATIC_CELLS,
    defaultText: AUTOMATIC_CELLS_TEXT,
    ...of,
  };
  return { ...entry, choices: (context, record) => withHeld(choices(context, record), record?.[entry.key]) };
}

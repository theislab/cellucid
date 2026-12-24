/**
 * @fileoverview What a run reads that was made on other cells than its own:
 * the one rule of it, for every input of every method.
 *
 * - **What says something of each cell** (a label, a pseudotime, a latent
 *   space, an embedding: `OF_EACH_CELL`) stays that cell's whatever cells it
 *   was made beside, so it is read as it is by a run on any of the cells it
 *   was made on.
 * - **What was made of the cells together** is of exactly those cells. A
 *   neighbor graph cut to a part of its cells loses the edges to the others,
 *   and what is left falls into pieces (a clustering of it finds hundreds);
 *   genes chosen on every cell are not the ones that vary among a part of
 *   them; an abstraction of groups counts their every cell.
 *
 * An input left to Automatic that is not of the run's cells by this rule is
 * read of them all the same: the result its method made on them with the same
 * options where there is one, else made first on them with the options the one
 * found was asked with, beside it, so nothing made from that one changes. What
 * the file stores is of every cell of the file, and is made again so with the
 * options its own record says. One no method here makes, one whose record says
 * too little, one chosen by hand, and one that would again be of more cells
 * than the run's modality measured, is read as it is, and said so
 * (`inputApart`, `MethodPlan.inputsApart`): in one line before the run, and
 * with its cells by the step and the result after it.
 *
 * `resolve.js` applies it: to a computed result (`cellsAgainst`), to what the
 * file stores (`storedApart`, `STORED_AGAIN`), and to both in one place
 * (`standsFor`, `madeOrStored`); it says it by `readsOthers`. A landing
 * asks it (`readBeside`) which runs read an array computed beside the one
 * the data mapping names, and says that (`landing.js` `besideMapped`).
 *
 * A computed input that no longer matches what it was made from (`resolve.js`
 * `outOfDate`) follows the same rule: left to Automatic it is made again first
 * as it was asked, in its place, or beside it where it is of more cells than
 * the run's (`staysApart`, `madeAgain`). One chosen by hand, and one the run's
 * method makes none of (the PAGA a layout starts from), is read as it is, and
 * said so (`inputStale`, `MethodPlan.inputsStale`).
 *
 * @module app/compute/input-cells
 */

import { formatCount, formatCountOf } from '../../utils/format-units.js';

/** The slots of what says something of each cell by itself. */
export const OF_EACH_CELL = Object.freeze(['obs', 'obsm']);

/**
 * An input a run reads as it is though it is of other cells: how many it was
 * made on, and the words of it (`apartLine`, `apartSentence`).
 *
 * @typedef {{role: string, made: number, line: string, sentence: string}} InputApart
 */

/**
 * A computed input a run reads as it is though it is out of date, in words.
 *
 * @typedef {{role: string, line: string, sentence: string}} InputStale
 */

/** What a line calls an input of a kind, any other an input, and what reading it for other cells leaves of it. */
const APART = Object.freeze({
  graph: Object.freeze({ called: 'Graph', leaves: 'only its edges among these are read' }),
  genes: Object.freeze({ called: 'Genes', leaves: 'they need not be the genes that vary among these' }),
  result: Object.freeze({ called: 'Result', leaves: 'its numbers are of the cells it was made on' }),
});

/**
 * Whether ascending `cells` hold every one of ascending `some`.
 *
 * @param {Uint32Array} cells
 * @param {Uint32Array} some
 */
export function holdsEvery(cells, some) {
  let at = 0;
  for (let i = 0; i < some.length; i++) {
    while (at < cells.length && cells[at] < some[i]) at++;
    if (at === cells.length || cells[at] !== some[i]) return false;
  }
  return true;
}

/**
 * An input read as it is, in words: the line of the form ("Graph of other
 * cells"), and with its cells what the line's (i), the step and the result
 * say of it.
 *
 * @param {{role: string, kind: string, key: string, made: number, cells: number}} read - `made`: how many cells it was made on; `cells`: how many the run is of
 * @returns {InputApart}
 */
export function inputApart({ role, kind, key, made, cells }) {
  const { called = 'Input', leaves = 'those it was not made on have no value of it' } = APART[kind] ?? {};
  return Object.freeze({
    role,
    made,
    line: `${called} of other cells`,
    sentence: `${key} was made on ${formatCountOf(made, 'cell')}, not on the ${formatCount(cells)} of this run: ${leaves}.`,
  });
}

/**
 * A computed input read as it is though it no longer matches what it was made
 * from, in words: the line of the form ("Graph out of date"), and what the
 * line's (i) and the step say of it.
 *
 * @param {{role: string, kind: string, key: string}} read
 * @returns {InputStale}
 */
export function inputStale({ role, kind, key }) {
  return Object.freeze({
    role,
    line: `${APART[kind]?.called ?? 'Input'} out of date`,
    sentence: `${key} is out of date and is read as it is: compute it again, then this, to have both of the data as they are now.`,
  });
}

/**
 * What a plan or its price reads as it is though it is of other cells, then
 * though it is out of date: what every place that says so says.
 *
 * @param {{inputsApart: ReadonlyArray<InputApart>, inputsStale: ReadonlyArray<InputStale>}} plan
 * @returns {Array<InputApart|InputStale>}
 */
export const readAsItIs = ({ inputsApart, inputsStale }) => [...inputsApart, ...inputsStale];

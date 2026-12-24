/**
 * @fileoverview What is said of values another version of Cellucid made.
 *
 * Values say which code is behind them (`data/kept/result-code.js`): a
 * computed result's, and an analysis's, which computes by code of its own
 * and reads computed results. Where a method behind them is another version
 * now, they are shown as they are and are out of date, and this says it, in
 * the same words of a computed result (`results.js`) and of an analysis
 * (`analysis/ui/analysis-types/base/form-based-analysis.js`): which methods,
 * and what makes the values with this version. Running it again does, unless
 * what it reads is itself another version's: a result shown is run again
 * first, and one the open file holds as it was made then is computed here
 * first.
 *
 * Values computed while parts of the dataset's file were missing, taken as
 * zero (`data/anndata/missing-parts.js`), are out of date the same way once
 * they are read otherwise: the parts are there now, or it is another visit.
 *
 * @module app/compute/other-version
 */

import { analysisModeNamed } from '../analysis/options/analysis-modes.js';
import { otherCodeOf, partsMissingIn } from '../../data/kept/result-code.js';
import { listNames, plainSentence } from '../actions/targets/names.js';
import { RESULT_METHODS } from './methods/index.js';

/** What a person calls the method or the analysis `id` names in a code. */
const titleOf = id => (RESULT_METHODS.find(method => method.id === id) ?? analysisModeNamed(id))?.title ?? id;

/**
 * What is said of values whose code names a method that is another version
 * now: `words`, which methods made them (what a file of them holds, where
 * its format has a place for it), and `reason`, why they are out of date
 * and what makes them with this version. Null for values of today's code.
 *
 * @param {string} code - The code behind the values
 * @param {ReadonlyArray<Pick<import('./results.js').ReadArray, 'result'|'code'> & {name: string|null}>} read - What a
 *   run now reads; `name` null: what it makes or runs first itself, which nobody has to
 * @param {string|null} [partsMissing] - The mark of the open file's reading while parts of it are missing (`computed-data.js`
 *   `partsMissing`)
 * @returns {{words: string, reason: string}|null}
 */
export function otherVersionOf(code, read, partsMissing = null) {
  const others = otherCodeOf(code);
  const readOtherwise = each => partsMissingIn(each).some(mark => mark !== partsMissing);
  if (others.length === 0 && !readOtherwise(code)) return null;
  const [words, again] = others.length === 0
    ? ['Computed while parts of the dataset were missing, taken as zero', 'Run again reads what is there now.']
    : [`Made with ${others.map(titleOf).join(' and ')} of another version of Cellucid`, 'Run again makes it with this one.'];
  const old = read.filter(each => each.name !== null && (otherCodeOf(each.code).length > 0 || readOtherwise(each.code)));
  const namesOf = some => [...new Set(some.map(each => each.name))];
  const here = namesOf(old.filter(each => each.result !== null));
  const file = namesOf(old.filter(each => each.result === null));
  const first = [
    ...(here.length === 0 ? [] : [`run ${listNames(here)} again`]),
    ...(file.length === 0 ? [] : [`compute ${listNames(file)} here (the file holds it as it was made then)`]),
  ];
  return { words, reason: `${words}: ${first.length === 0 ? again : `${plainSentence(first.join(' and '))} first, then this.`}` };
}

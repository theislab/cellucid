/**
 * @fileoverview What a press on Run or Run again is answered where its result
 * is there already, made with the same options from the same data: nothing
 * runs, so no card, no step and no change on the plot would tell the person
 * that the press was taken.
 *
 * @module app/compute/ui/computed-already
 */

import { PLACES, placePath } from '../../../words/place-names.js';
import { notices } from '../../../utils/notices.js';
import { upperFirst } from '../../../utils/text-case.js';

/**
 * @param {{outcome: any, step: object|null}|null} done - What the dispatch answered
 * @param {string} title - The method's
 */
export function sayComputedAlready(done, title) {
  if (done === null || done.outcome?.ran !== false || done.step !== null) return;
  notices.info(`${upperFirst(title)} is computed already with these options, on the data as it is now, so nothing ran. Its result is in ${placePath(PLACES.analysis, PLACES.computed)}.`, {
    title: upperFirst(title), category: 'calculation', line: 'Computed already',
  });
}

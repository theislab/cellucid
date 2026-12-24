/**
 * @fileoverview What an agent is told with what it reads while something
 * opens. The person sees the page at work; an agent sees an answer like any
 * other, and tells the person that this is what is shown. Three openings
 * leave a read half way:
 *
 * - **a saved history or a session**: its history is in place first, with the
 *   conversation, and the page then computes again those results its last state
 *   needs that this browser does not hold (a host that gives its files no
 *   version, a session file that leaves them out), which can take minutes: a
 *   read meanwhile answers with every cell, no filter and no field of that work;
 * - **a large dataset** (`data/opening-rest.js`): its first view is drawn, and
 *   the rest of the cells asked for are read in the background: a count is of
 *   the cells open so far. What an agent computes or writes waits for them
 *   (`actions/catalog.js` `awaitsOpening`);
 * - **another dataset**: until its first view is drawn a read is of the one
 *   shown before.
 *
 * @module app/agent/while-opening
 */

import { isHistoryOpening } from '../history/current.js';
import { openingGrows, openingUnderWay } from '../../data/opening-rest.js';

/** Said after such a read's result. */
export const OPENING_NOTE = '[Cellucid: read while a saved history is still opening: its results are being computed again, so a field, embedding, color, filter or count here is not yet the one saved, and nothing missing is lost. compute_list says how far it is, and a change you ask for waits for it. Tell the person that it is still opening, not that this is what is shown.]';

/** Said after a read of the cells of a dataset that still grows to those asked for. */
export const GROWING_NOTE = '[Cellucid: read while the dataset is still opening: the rest of the cells asked for are being read, so a count or a number here is of the cells open so far. A computation, an analysis or a file you ask for waits for them all; dataset_summary with when_open answers once they are open. Tell the person that it is still opening, not that a part was opened.]';

/** Said after a read while another dataset, or this one with other cells, is on its way to the screen. */
export const REPLACED_NOTE = '[Cellucid: read while a dataset is being opened, so this is of what was shown before it. Read it again once it is open: dataset_summary with when_open answers then.]';

/** The groups of actions whose reads answer nothing of the state shown. */
const APART_FROM_THE_STATE = new Set(['History', 'Library', 'Datasets', 'Stored']);

/**
 * The notes that what `definition` reads now is of a state on its way: asked
 * before a call runs and again once it ran (an opening may begin or end
 * meanwhile).
 *
 * @param {{effect: string, group: string}} definition
 * @returns {string[]}
 */
export function openingNotes(definition) {
  if (definition.effect !== 'read' || APART_FROM_THE_STATE.has(definition.group)) return [];
  if (isHistoryOpening()) return [OPENING_NOTE];
  if (openingGrows()) return [GROWING_NOTE];
  return openingUnderWay() === null ? [] : [REPLACED_NOTE];
}

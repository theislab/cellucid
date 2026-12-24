/**
 * @fileoverview Whether this page may be ended now and shown again later with
 * nothing lost: what a program that shows it unseen asks before it ends the
 * browser of a page nobody asks anything of (cellucid-python's
 * `_hidden_page.py`), to give its memory back.
 *
 * The program asks with the event `REST_EVENT` on the window, whose `detail`
 * the page answers in (`{may}`). An answer is given at once, and only yes when
 * all of it holds: nothing is under way, all of the work is in the history
 * this browser keeps, its last write confirmed (a page shown again goes on
 * from there: a session file saved elsewhere is not enough), and the computed
 * results that last only as long as this opening take no more than
 * `AGAIN_MOST_MS` to make again. A page with no one to answer leaves `may` as
 * the program set it: no.
 *
 * @module app/page-rest
 */

/** What a program asks with (`_hidden_page.py` `MAY_REST`). */
export const REST_EVENT = 'cellucid-rest';

/** The longest that what is lost with the page may take to make again: whoever comes back waits for it. */
export const AGAIN_MOST_MS = 60_000;

/**
 * Answer for this page from now on.
 *
 * @param {{atWork: () => boolean, keptHere: () => boolean, againMs: () => number, windowOwner?: Window}} options -
 *   `atWork`: whether an action or a job is under way; `keptHere`: whether this browser keeps all of the work
 *   (`DatasetHistories.keptHere`); `againMs`: how long the results that go with the page took to make
 *   (`ComputedData.againMs`)
 * @returns {() => void} the page answers no more
 */
export function answerRest({ atWork, keptHere, againMs, windowOwner = window }) {
  /** @param {Event} event */
  const answer = event => {
    /** @type {CustomEvent<{may: boolean}>} */ (event).detail.may = !atWork() && keptHere() && againMs() <= AGAIN_MOST_MS;
  };
  windowOwner.addEventListener(REST_EVENT, answer);
  return () => windowOwner.removeEventListener(REST_EVENT, answer);
}

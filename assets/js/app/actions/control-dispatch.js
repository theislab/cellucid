/**
 * @fileoverview How a control dispatches an action (`app/actions/`): the
 * change it asks for is made, recorded and undoable the same way an agent's
 * or a notebook's is. What the person needs to hear is said once: a refusal
 * as its own sentence, any other failure after what was being done; a choice
 * a newer one replaced, or one stopped, is not a failure.
 *
 * A drag (a slider, a color picker) dispatches the latest value only: while
 * one dispatch runs, newer values replace each other and the last one is
 * dispatched next (`createLatestDispatch`), so a fast drag never queues one
 * step per frame; the action's `coalesce` makes the drag one step.
 *
 * A press goes by what was asked for last, not by what is still shown while
 * that is under way (`dispatchChoice`, `askedValues`).
 *
 * @module app/actions/control-dispatch
 */

import { getActions } from './index.js';
import { ActionRefused } from './dispatcher.js';
import { notices } from '../../utils/notices.js';
import { getOpeningProgress } from '../../data/opening-progress.js';
import { isCancellation } from '../../utils/abort.js';
import { failureDetails, failureSentence, isReported, sayFailure } from '../../utils/errors.js';
import { promiseWithResolvers } from '../../utils/promise-resolvers.js';
import { sameJson } from '../utils/same-json.js';

/**
 * A failure nobody needs to hear of (again): superseded by a newer choice,
 * stopped, or already said by the surface that met it (`markReported`).
 */
export function isQuietFailure(error) {
  return isCancellation(error) || isReported(error) || (error instanceof ActionRefused && error.kind === 'superseded');
}

/**
 * The words a failure is said with: a refusal's own sentence; anything else
 * after what was being done, a broken invariant as one (`sayFailure`, its
 * own words under Details).
 */
function sayDispatchFailure(error, failure = null) {
  if (error instanceof ActionRefused || failure === null) return failureSentence(error);
  return `${failure}: ${sayFailure(error)}`;
}

/**
 * Say a dispatch's failure (`failure`: what was being done, said before
 * anything but a refusal); nothing for a quiet one. It is about what was
 * open when the control was used, so the next opening withdraws it
 * (`untilNextOpening`): a field's failure would otherwise stay through the
 * datasets opened after it. A control with a line of its own says it there
 * (`onFailure`, given the sentence), and no notice does.
 */
export function reportActionFailure(error, { failure = null, category = 'filter', onFailure = null } = {}) {
  if (isQuietFailure(error)) return;
  if (!(error instanceof ActionRefused)) console.error(error);
  if (onFailure !== null) {
    onFailure(sayDispatchFailure(error), error);
    return;
  }
  try {
    getOpeningProgress().untilNextOpening(
      notices.error(sayDispatchFailure(error, failure), { category, ...failureDetails(error) })
    );
  } catch (notificationError) {
    // A page being torn down has nowhere to say it; the console has it.
    console.error(`[actions] ${sayDispatchFailure(error, failure)}`, notificationError);
  }
}

/**
 * Dispatch `type` from a control, origin `user`.
 *
 * @param {string} type
 * @param {object|(() => object)} params - A function for one of the view in focus that names it (`targets/views.js`
 *   `ofViewInFocus`)
 * @param {{failure?: string|null, category?: string, signal?: AbortSignal|null, onFailure?: ((sentence: string, error: unknown) => void)|null}} [options]
 * @returns {Promise<{outcome: unknown, step: object|null}|null>} null when it
 *   failed (said) or was superseded
 */
export async function dispatchFromControl(type, params, { failure = null, category = 'filter', signal = null, onFailure = null } = {}) {
  try {
    return await getActions().dispatch(type, params, signal === null ? {} : { signal });
  } catch (error) {
    reportActionFailure(error, { failure, category, onFailure });
    return null;
  }
}

/**
 * Choose among what the page shows (a page, a step, a coloring) from a
 * control: dispatched with `dispatch`, unless it is chosen already. A choice
 * is shown only once the actions before it are done, so a press until then
 * goes by what was asked for last, not by what is still shown: a double-click
 * asks once, and a press back to what is shown is a choice too.
 *
 * @template T
 * @param {string} type
 * @param {object} params
 * @param {() => boolean} shown - Whether the page shows it now
 * @param {() => T|Promise<T>} dispatch
 * @returns {Promise<T|true|null>} what `dispatch` answers; for a choice made
 *   already true once it is shown, or null when it came to nothing
 */
export async function dispatchChoice(type, params, shown, dispatch) {
  const last = getActions().askedLast(type);
  if (last === null ? !shown() : last.type !== type || !sameJson(last.params, params)) return dispatch();
  await last?.ended();
  return shown() ? true : null;
}

/**
 * The parameters an action of `type` was last asked with, for the subject `of`
 * names (its parameters, say `{view}`), while it is under way, or null: what
 * a control that turns to the next value goes on from.
 *
 * @param {string} type
 * @param {object} [of]
 * @returns {object|null}
 */
export function askedValues(type, of = {}) {
  const last = getActions().askedLast(type);
  if (last === null || last.type !== type) return null;
  return Object.keys(of).every(key => sameJson(last.params[key], of[key])) ? last.params : null;
}

/**
 * The view a coloring chosen in a menu now is for, as the menu shows the
 * choice until its action begins: the one in focus, or null, whichever comes
 * to be in focus, while the views change (a view being kept takes the focus).
 *
 * @param {{getActiveViewId: () => string}} state
 * @returns {string|null}
 */
export function viewOfChoice(state) {
  return getActions().viewsChanging() ? null : state.getActiveViewId();
}

/**
 * A dispatcher for a drag: `push(params)` dispatches now when nothing of it
 * runs, else keeps `params` as the next one, replacing any kept before.
 * `flush()` resolves once the last value pushed is dispatched.
 *
 * @param {string} type
 * @param {{failure?: string|null, category?: string, onSettled?: () => void}} [options]
 *   `onSettled`: called when the last dispatch of a burst settles
 */
export function createLatestDispatch(type, { failure = null, category = 'filter', onSettled = () => {} } = {}) {
  let running = null;
  // The parameters of the dispatch running (as JSON), and the next ones.
  let runningKey = null;
  let next = null;
  let idle = Promise.resolve();
  let resolveIdle = null;

  function run(params) {
    runningKey = JSON.stringify(params);
    running = dispatchFromControl(type, params, { failure, category }).finally(() => {
      running = null;
      runningKey = null;
      if (next !== null) {
        const queued = next;
        next = null;
        run(queued);
        return;
      }
      resolveIdle?.();
      resolveIdle = null;
      onSettled();
    });
  }

  return Object.freeze({
    push(params) {
      if (running !== null) {
        // The value running is the latest again: nothing more to dispatch.
        next = JSON.stringify(params) === runningKey ? null : params;
        return;
      }
      const gate = promiseWithResolvers();
      idle = gate.promise;
      resolveIdle = gate.resolve;
      run(params);
    },
    /** Drop the value waiting to be dispatched (the person stopped the work). */
    clear() { next = null; },
    /** Whether a value pushed is not dispatched and settled yet. */
    get pending() { return running !== null; },
    flush: () => idle,
  });
}

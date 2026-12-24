/**
 * @fileoverview Carry over as a person meets it (`../carry-over.js`): asked
 * first, with every result that will be computed again, the name each new
 * one takes and one price for all, then run, then told, with a button that
 * shows what was made.
 *
 * Asked from three places: the notification a correction ends with, the
 * line above the Computed row's results that says how many are from before
 * the correction, and the correction's own Use menu. The runs themselves
 * are ordinary ones, each in the queue with its card and its Cancel.
 *
 * @module app/compute/ui/carry-over
 */

import { dispatchFromControl, reportActionFailure } from '../../actions/control-dispatch.js';
import { showConfirmDialog } from '../../ui/components/confirm-dialog.js';
import { getOpeningProgress } from '../../../data/opening-progress.js';
import { formatCountOf } from '../../../utils/format-units.js';
import { notices } from '../../../utils/notices.js';
import { dispatchShowAction } from '../landing.js';
import { timeSaid } from '../price-said.js';

/** One result to compute again, in the dialog's list: what it is, what the new one is called, and what gives way to it. */
function requestWords({ was, name, replaces }) {
  return `${was} → ${name}${replaces.length === 0 ? '' : ' (in place of the one there)'}`;
}

/** What a press is answered where nothing is left to compute, a line and its sentence: the card of a correction's run outlasts what it offers. */
const NOTHING_SAID = Object.freeze({
  'under way': () => ({ line: 'Carrying over now', sentence: 'What was computed before is being computed again now: what is left is offered once that is done.' }),
  removed: () => ({ line: 'The result was removed', sentence: 'The result this was offered for is no longer there: Undo brings it back, or run it again.' }),
  carried: ({ to }) => ({ line: 'Nothing left to carry over', sentence: `Everything computed before is there on ${to} already, beside the old.` }),
});

/** The first of the results made that a view shows as cells laid out, else that colors them; null where none does. */
function shownFirst(compute, ids) {
  const rows = compute.results().filter(row => ids.includes(row.id));
  const offered = rows.flatMap(row => compute.showActions(row));
  return offered.find(shows => shows.type === 'view.embedding.set') ?? offered.find(shows => shows.type === 'color.by') ?? null;
}

/**
 * Ask about carrying over to a correction, and do it when the person says so.
 *
 * @param {{carryOver: ReturnType<typeof import('../carry-over.js').createCarryOver>, results: Function, showActions: Function}} compute
 * @param {string} id - The correction
 * @param {{getHistory: () => (object|null)}} page
 */
export async function askCarryOver(compute, id, { getHistory }) {
  const dispatch = (type, params) => dispatchFromControl(type, params, { category: 'analysis' });
  let plan;
  try {
    plan = await compute.carryOver.plan(id);
  } catch (error) {
    reportActionFailure(error, { category: 'analysis' });
    return;
  }
  if (plan.nothing !== null) {
    const { line, sentence } = NOTHING_SAID[plan.nothing](plan);
    notices.info(sentence, { title: 'Carry over', category: 'calculation', line });
    return;
  }

  async function carry() {
    const made = await compute.carryOver.run(plan, dispatch);
    // A run that stopped has said why itself; what landed is there, and what is left is offered again.
    if (made.length < plan.requests.length) return;
    const shows = shownFirst(compute, made);
    const names = plan.requests.map(request => request.name).join(', ');
    const said = notices.success(`Computed again on ${plan.to}: ${names}. The ones before it stay.`, {
      title: `Carried over to ${plan.title}`, category: 'calculation', line: `${formatCountOf(made.length, 'new result')} beside the old`,
      ...(shows === null ? {} : { action: { label: `${shows.label} ${shows.name}`, run: () => { void dispatchShowAction(shows, dispatch, getHistory()); } }, duration: 0 }),
    });
    getOpeningProgress().untilNextOpening(said);
  }

  const count = plan.requests.length;
  showConfirmDialog({
    title: `Carry over to ${plan.title}`,
    ofDataset: true,
    message: `Computes ${count === 1 ? 'this result' : `these ${formatCountOf(count, 'result')}`} again on ${plan.to}, with the options ${count === 1 ? 'it' : 'they'} had (${timeSaid(plan.time).words}). What is there now stays, to compare with.`,
    details: plan.requests.map(requestWords),
    confirmText: 'Carry over',
    tone: 'primary',
    onConfirm: () => { carry().catch(error => reportActionFailure(error, { category: 'analysis' })); },
    onAlternative: undefined,
    onCancel: undefined,
  });
}

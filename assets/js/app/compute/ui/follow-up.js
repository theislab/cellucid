/**
 * @fileoverview What follows a result as a person meets it
 * (`../follow-ups.js`): asked first, with every run and the name its result
 * takes and one price for all, then run, then told, with a button that shows
 * what was made: the cells laid out and colored by the clusters, and the
 * analysis that draws the result by them.
 *
 * Asked from two places: under the plot of the analysis that draws the
 * result, and the result's own Use menu in the Computed row. The runs are
 * ordinary ones, each in the queue with its card and its Cancel.
 *
 * @module app/compute/ui/follow-up
 */

import { dispatchFromControl, reportActionFailure } from '../../actions/control-dispatch.js';
import { analysisShowing } from '../../analysis/options/analysis-modes.js';
import { showConfirmDialog } from '../../ui/components/confirm-dialog.js';
import { getOpeningProgress } from '../../../data/opening-progress.js';
import { notices } from '../../../utils/notices.js';
import { PLACES, placePath } from '../../../words/place-names.js';
import { dispatchAsOne } from '../landing.js';
import { timeSaid } from '../price-said.js';

const COMPUTED = placePath(PLACES.analysis, PLACES.computed);

/** What a press is answered where nothing is left to compute, a line and its sentence: a button may outlast what it offers. */
const NOTHING_SAID = Object.freeze({
  'under way': { line: 'Computing now', sentence: `This is being computed now: its runs are in the queue under ${COMPUTED}.` },
  removed: { line: 'The result was removed', sentence: 'The result this was offered for is no longer there: Undo brings it back, or run it again.' },
  there: { line: 'Computed already', sentence: `Its neighbors, clusters and layout are there already, under ${COMPUTED}.` },
});

/** @typedef {{followUps: ReturnType<typeof import('../follow-ups.js').createFollowUps>, results: Function, showActions: Function}} Compute */

/**
 * The actions that show what was made of the result `id`: the layout, the
 * clusters as its colors, and the result by the clusters in the analysis
 * that draws it.
 *
 * @param {Compute} compute
 * @param {string} id
 * @returns {Array<{type: string, params: object}>}
 */
export function showingActions(compute, id) {
  const rows = compute.results();
  const rowOf = resultId => rows.find(row => row.id === resultId);
  const shows = [...compute.followUps.madeOf(id).entries()].filter(([method]) => method !== null).flatMap(([, made]) => compute.showActions(rowOf(made.id)));
  const layout = shows.find(({ type }) => type === 'view.embedding.set');
  const colors = shows.find(({ type }) => type === 'color.by');
  const result = rowOf(id);
  const drawnBy = result === undefined ? null : analysisShowing(result.method);
  return [
    ...(layout === undefined ? [] : [...layout.before, { type: layout.type, params: layout.params }]),
    ...(colors === undefined ? [] : [{ type: colors.type, params: colors.params }]),
    ...(colors === undefined || drawnBy === null ? [] : [{ type: `analysis.${drawnBy.name}.set`, params: { show: true, options: { result: result.result, by: colors.params.field.key } } }]),
  ];
}

/**
 * Ask about the runs that follow a result, and do them when the person says so.
 *
 * @param {Compute} compute
 * @param {string} id - The result
 * @param {{getHistory: () => (object|null)}} page
 */
export async function askFollowUp(compute, id, { getHistory }) {
  const dispatch = (type, params) => dispatchFromControl(type, params, { category: 'analysis' });
  let plan;
  try {
    plan = await compute.followUps.plan(id);
  } catch (error) {
    reportActionFailure(error, { category: 'analysis' });
    return;
  }
  const { title } = plan;
  if (plan.nothing !== null) {
    const { line, sentence } = NOTHING_SAID[plan.nothing];
    notices.info(sentence, { title: title || 'Computed', category: 'calculation', line });
    return;
  }

  async function follow() {
    // A run that stopped has said why itself; what landed is there, and what is left is offered again.
    if (!await compute.followUps.run(plan, dispatch)) return;
    const said = notices.success(`Computed on ${plan.of}: ${plan.requests.map(({ name }) => name).join(', ')}.`, {
      title, category: 'calculation', line: 'Clusters and their layout are ready',
      action: { label: 'Show', run: () => { void dispatchAsOne(showingActions(compute, id), { name: 'Show the clusters by copy number', dispatch, history: getHistory() }); } }, duration: 0,
    });
    getOpeningProgress().untilNextOpening(said);
  }

  showConfirmDialog({
    title,
    message: `Computes the cells' neighbors on ${plan.of}, their clusters and a layout (${timeSaid(plan.time).words}). The clusters and layouts there now stay.`,
    details: plan.requests.map(({ what, name }) => `${what} → ${name}`),
    confirmText: 'Compute',
    tone: 'primary',
    onConfirm: () => { follow().catch(error => reportActionFailure(error, { category: 'analysis' })); },
    onAlternative: undefined,
    onCancel: undefined,
  });
}

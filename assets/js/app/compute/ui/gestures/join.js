/**
 * @fileoverview Join: a line drawn from one cluster into another merges the
 * first into the second, as the legend's drag does: the step is the
 * existing `category.merge` (the merged category named as the legend names
 * it). Its ends: the category most of the cells drawn within
 * `JOIN_END_PX` of the line's first and of its last point hold, in the
 * labeling the line's pane is colored by (`cut.js` `majorityCode`). An end
 * on no cell of a category, or both ends in one, records nothing and the
 * line says what to draw. The merge of a file's column colors the view in
 * focus by the column it makes, so the line's pane is selected first.
 *
 * @module app/compute/ui/gestures/join
 */

import { nearCells, prepareInSlices } from '../../../../rendering/selection-gesture-queries.js';
import { majorityCode } from './cut.js';
import { NEXT, joinDone, joinMissed, noLabeling } from './words.js';

/** How near an end of the line a cell is read as that end's, in CSS pixels. */
export const JOIN_END_PX = 16;

/**
 * The categories a join's ends are in, from the cells near each end.
 *
 * @param {{codes: ArrayLike<number>, missing: number}} labeling
 * @param {ArrayLike<number>} start - Open cells near the first point
 * @param {ArrayLike<number>} end - Open cells near the last point
 * @returns {{from: number|null, into: number|null}}
 */
function joinEnds(labeling, start, end) {
  return { from: majorityCode(labeling, start), into: majorityCode(labeling, end) };
}

/**
 * The step a join records.
 *
 * @param {string} field - The field as the page shows it
 * @param {string} category - Whose cells move
 * @param {string} into - The category they join
 * @returns {{type: string, params: Record<string, unknown>}}
 */
export function joinStep(field, category, into) {
  return { type: 'category.merge', params: { field: { source: 'obs', key: field }, category, into } };
}

export const JOIN = Object.freeze({
  id: 'join',
  mode: /** @type {'line'} */ ('line'),
  next: () => NEXT.join,
  /**
   * @param {import('../../../../rendering/stroke-gesture.js').Stroke} stroke
   * @param {any} ctx
   */
  async stroke(stroke, ctx) {
    const labeling = await ctx.labelingOf(stroke.viewId);
    if (labeling === null) return { say: noLabeling('join') };
    await prepareInSlices(stroke.projected, { signal: ctx.signal });
    const near = point => nearCells({ projected: stroke.projected, point, radius: JOIN_END_PX });
    const { from, into } = joinEnds(labeling, near(stroke.points[0]), near(stroke.points[stroke.points.length - 1]));
    if (from === null || into === null) return { say: joinMissed(false) };
    if (from === into) return { say: joinMissed(true) };
    const category = String(labeling.categories[from]);
    const target = String(labeling.categories[into]);
    return {
      step: { ...joinStep(labeling.name, category, target), view: stroke.viewId },
      done: outcome => joinDone({ category, into: target, merged: outcome?.merged ?? target, field: labeling.name }),
    };
  },
});

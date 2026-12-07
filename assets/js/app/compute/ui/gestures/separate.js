/**
 * @fileoverview Separate: two regions drawn one after the other in one view
 * are separated at the lowest resolution of the ladder that gives each its
 * own cluster.
 *
 * The first region stays drawn, dimmed, until the second is let go (or
 * Escape clears it). The cells of each are those drawn inside it
 * (`LassoHitTest`); a cell inside both counts for neither. Two regions are
 * **separated** at a resolution where their majority clusters differ and each
 * holds at least `CUT_CLEAN_SHARE` of its region: the judge of the search
 * (`numerics/programs/leiden-search.js` `splitsCleanly`), so a ladder already
 * computed and a search answer alike.
 *
 * - **A ladder computed** for the view (`scrub.js` `mountedLadder`): the
 *   lowest of its rungs that separates them; the step colors the view by
 *   that rung (it exists: computing it again would record nothing new). None
 *   does: the line says so.
 * - **Else** the search over every cell the row's form clusters, at the
 *   ladder the method's sweep offers (`gestureOptions` `ladder`), with no
 *   second ladder; then the step is the method at the resolution found,
 *   under its usual name, shown.
 *
 * @module app/compute/ui/gestures/separate
 */

import { LassoHitTest, prepareInSlices } from '../../../../rendering/selection-gesture-queries.js';
import { splitsCleanly } from '../../../../numerics/programs/leiden-search.js';
import { CUT_CLEAN_SHARE } from './cut.js';
import { mountedLadder } from './scrub.js';
import { NEXT, OTHER_VIEW, REGION_EMPTY, ladderFound, ladderNone, noneFound, searching, separateDone } from './words.js';

/**
 * The cells of each of two regions that the other does not hold, each
 * ascending.
 *
 * @param {ArrayLike<number>} a - Ascending open cells
 * @param {ArrayLike<number>} b - Ascending open cells
 * @returns {{left: Uint32Array, right: Uint32Array}}
 */
export function regionsApart(a, b) {
  const left = [];
  const right = [];
  let i = 0;
  let j = 0;
  while (i < a.length || j < b.length) {
    if (j === b.length || (i < a.length && a[i] < b[j])) left.push(a[i++]);
    else if (i === a.length || b[j] < a[i]) right.push(b[j++]);
    else { i++; j++; }
  }
  return { left: Uint32Array.from(left), right: Uint32Array.from(right) };
}

/**
 * A side's labels in a rung's codes, in a list of its own: a cell of no
 * category is −1, as the search counts a vertex in no cluster.
 *
 * @param {{codes: ArrayLike<number>, missing: number}} rung
 * @param {ArrayLike<number>} cells
 * @returns {Int32Array}
 */
export function sideLabels({ codes, missing }, cells) {
  return Int32Array.from(cells, cell => (codes[cell] === missing ? -1 : codes[cell]));
}

/**
 * The lowest rung (ascending) that separates the sides, or null.
 *
 * @template {{codes: ArrayLike<number>, missing: number}} R
 * @param {ReadonlyArray<R>} rungs - Ascending, each with its codes
 * @param {{left: ArrayLike<number>, right: ArrayLike<number>}} sides
 * @param {number} share
 * @returns {R|null}
 */
export function lowestSeparating(rungs, sides, share) {
  return rungs.find(rung => splitsCleanly(sideLabels(rung, sides.left), sideLabels(rung, sides.right), share)) ?? null;
}

/**
 * The step of a separation found by a search: the method over every cell at
 * the resolution found, under its usual name, shown.
 *
 * @param {{action: string}} method
 * @param {{each: string, list: string, restrict: string|null}} options
 * @param {Record<string, unknown>} draft
 * @param {number} value
 */
export function separateStep(method, options, draft, value) {
  return {
    type: method.action,
    params: {
      ...draft,
      ...(options.restrict === null ? {} : { [options.restrict]: null }),
      [options.list]: null,
      [options.each]: value,
      key_added: null,
      if_exists: 'replace',
      show: true,
    },
  };
}

/**
 * The tool: holds the first region until the second is drawn.
 */
export function createSeparate() {
  /** @type {{viewId: string, cells: Uint32Array}|null} */
  let first = null;
  return {
    id: 'separate',
    mode: /** @type {'region'} */ ('region'),
    next: () => (first === null ? NEXT.separate : NEXT.secondRegion),
    /** Forget the first region (the tool left, Escape). */
    reset() {
      first = null;
    },
    /**
     * @param {import('../../../../rendering/stroke-gesture.js').Stroke} stroke
     * @param {any} ctx
     */
    async stroke(stroke, ctx) {
      if (first !== null && first.viewId !== stroke.viewId) return { say: OTHER_VIEW };
      const lasso = new LassoHitTest({ projected: stroke.projected });
      await prepareInSlices(lasso, { signal: ctx.signal });
      for (const point of stroke.points) lasso.appendVertex(point.x, point.y);
      const cells = Uint32Array.from(lasso.hits().toArray());
      if (first === null) {
        if (cells.length === 0) return { say: REGION_EMPTY };
        first = { viewId: stroke.viewId, cells };
        return { say: NEXT.secondRegion, keep: stroke };
      }
      const sides = regionsApart(first.cells, cells);
      first = null;
      if (sides.left.length === 0 || sides.right.length === 0) return { say: REGION_EMPTY, keep: null };
      const { method, options } = ctx;
      const ladder = mountedLadder(ctx.results(), method, options, ctx.coloredKey(stroke.viewId));
      if (ladder !== null) {
        const rungs = [];
        for (const rung of ladder) rungs.push({ ...rung, ...(await ctx.rungCodes(rung.key)) });
        const found = lowestSeparating(rungs, sides, CUT_CLEAN_SHARE);
        if (found === null) return { say: ladderNone(ladder.map(rung => rung.value)), keep: null };
        return {
          keep: null,
          step: { type: 'color.by', params: { field: { source: 'obs', key: found.key } }, view: stroke.viewId, value: found.value },
          done: () => ladderFound({ value: found.value, name: found.key }),
        };
      }
      const what = 'gives the two regions clusters of their own';
      ctx.say(searching(what));
      const asked = separateStep(method, options, ctx.draft(), method.options.entry(options.each).default);
      const answer = await ctx.search(asked.params, { ladder: options.ladder, refine: 0, share: CUT_CLEAN_SHARE, sides });
      if (answer.found === null) return { say: noneFound(what, options.ladder, CUT_CLEAN_SHARE, 'region'), rungs: answer.rungs, keep: null };
      return {
        keep: null,
        rungs: answer.rungs,
        step: { ...separateStep(method, options, ctx.draft(), answer.found), view: stroke.viewId, value: answer.found },
        done: outcome => separateDone({ value: answer.found, name: outcome?.name ?? 'the clusters' }),
      };
    },
  };
}

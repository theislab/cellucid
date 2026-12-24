/**
 * @fileoverview Cut: a line drawn across a cluster sub-clusters it at the
 * lowest resolution that splits the line's two sides apart cleanly.
 *
 * 1. The cells within `CUT_BAND_PX` of the line, each on its side
 *    (`rendering/selection-gesture-queries.js` `StrokeBandHitTest`, in the
 *    projection of the pane the line was drawn in).
 * 2. **The cluster**: the category of the pane's labeling with the most of
 *    those cells, both sides together (`majorityCode`: of two as many, the
 *    smaller code; a cell of no category counts for none). **The sides**: the
 *    band's cells of that category on each side. A side with none: nothing
 *    runs, and the line says to draw across the cluster.
 * 3. **The search** (`app/compute/search.js`): the method restricted to the
 *    cluster, as the step would run it (the row's graph, iterations, seed
 *    and cells), at `CUT_LADDER`, then `CUT_REFINE_RUNGS` more inside the
 *    bracket below the first clean split; a clean split is one where the
 *    sides' majority sub-clusters differ and each holds at least
 *    `CUT_CLEAN_SHARE` of its side. None: the line says so, and nothing is
 *    recorded.
 * 4. **The step**: the method with the cluster restricted (its `restrict`
 *    option `{field, categories: [cluster]}`), at the resolution found, under
 *    the refinement's usual name, replacing it (`key_added: null`,
 *    `if_exists: 'replace'`: a cut on the refinement refines it in place),
 *    shown. It computes the clusters again from its recipe: replaying it
 *    never searches.
 *
 * The band, the ladders and the share are recipe constants of the gesture:
 * the docs and developer doc 40 (drawing on the plot) name them; the step records only the
 * resolution found.
 *
 * @module app/compute/ui/gestures/cut
 */

import { StrokeBandHitTest, prepareInSlices } from '../../../../rendering/selection-gesture-queries.js';
import { NEXT, cutDone, cutMissed, noLabeling, noneFound, notRefinable, searching } from './words.js';

/** How far from the line a cell is in the band, in CSS pixels on each side. */
export const CUT_BAND_PX = 24;

/** The first ladder of a cut's search: rising resolutions, each a worker. */
export const CUT_LADDER = Object.freeze([0.1, 0.2, 0.3, 0.5, 0.75, 1, 1.5, 2, 3, 5]);

/** The least share of each side its majority sub-cluster holds for a split to be clean (Separate's too). */
export const CUT_CLEAN_SHARE = 0.6;

/** The rungs of the second ladder, evenly inside the bracket below the first clean split. */
export const CUT_REFINE_RUNGS = 8;

/**
 * @typedef {object} Labeling - The labeling a pane is colored by, as the gestures read it (`draw-mode.js` `labelingOf`)
 * @property {string} name - The field as the page shows it
 * @property {string|null} runKey - The key a run names it by (`candidates.js` `labelingCandidates`); null for one a run reads no
 *   labeling of (a column of an obsm table)
 * @property {ArrayLike<number>} codes - A category code an open cell
 * @property {number} missing - The code of a cell of no category
 * @property {ReadonlyArray<unknown>} categories
 */

/**
 * The category most of `cells` hold (each list's cells counted), or null
 * when none holds one: of two as many, the smaller code.
 *
 * @param {{codes: ArrayLike<number>, missing: number}} labeling
 * @param {...ArrayLike<number>} lists - Open cell positions
 * @returns {number|null}
 */
export function majorityCode({ codes, missing }, ...lists) {
  /** @type {Map<number, number>} */
  const counts = new Map();
  for (const cells of lists) {
    for (let i = 0; i < cells.length; i++) {
      const code = codes[cells[i]];
      if (code !== missing) counts.set(code, (counts.get(code) ?? 0) + 1);
    }
  }
  let best = null;
  let most = 0;
  for (const [code, count] of counts) {
    if (count > most || (count === most && best !== null && code < best)) {
      best = code;
      most = count;
    }
  }
  return best;
}

/**
 * The cells of `cells` whose category is `code`, in their order.
 *
 * @param {{codes: ArrayLike<number>}} labeling
 * @param {ArrayLike<number>} cells
 * @param {number} code
 * @returns {Uint32Array}
 */
function cellsOf({ codes }, cells, code) {
  let count = 0;
  for (let i = 0; i < cells.length; i++) if (codes[cells[i]] === code) count++;
  const out = new Uint32Array(count);
  let at = 0;
  for (let i = 0; i < cells.length; i++) if (codes[cells[i]] === code) out[at++] = cells[i];
  return out;
}

/**
 * A cut's cluster and sides from the band's cells: the cluster most of the
 * band holds, and its cells on each side; null where the band holds no cell
 * of a category.
 *
 * @param {{codes: ArrayLike<number>, missing: number}} labeling
 * @param {{left: ArrayLike<number>, right: ArrayLike<number>}} band
 * @returns {{code: number, left: Uint32Array, right: Uint32Array}|null}
 */
function cutSides(labeling, band) {
  const code = majorityCode(labeling, band.left, band.right);
  if (code === null) return null;
  return { code, left: cellsOf(labeling, band.left, code), right: cellsOf(labeling, band.right, code) };
}

/**
 * The step a cut records: the form's options, the cluster restricted and the
 * value found, under the refinement's usual name, replacing it, shown.
 *
 * @param {{action: string}} method
 * @param {{each: string, list: string, restrict: string}} options - `define-method.js` `gestureOptions`
 * @param {Record<string, unknown>} draft - The row's form as it stands
 * @param {{field: string, category: string, value: number}} cut
 * @returns {{type: string, params: Record<string, unknown>}}
 */
export function cutStep(method, options, draft, { field, category, value }) {
  return {
    type: method.action,
    params: {
      ...draft,
      [options.restrict]: { field, categories: [category] },
      [options.list]: null,
      [options.each]: value,
      key_added: null,
      if_exists: 'replace',
      show: true,
    },
  };
}

/**
 * The tool. `ctx` is the drawing mode's (`draw-mode.js`): the method, its
 * gesture options, the form's draft, the pane's labeling, the search and
 * the signal that stops this stroke's work.
 */
export const CUT = Object.freeze({
  id: 'cut',
  mode: /** @type {'line'} */ ('line'),
  next: () => NEXT.cut,
  /**
   * @param {import('../../../../rendering/stroke-gesture.js').Stroke} stroke
   * @param {any} ctx
   */
  async stroke(stroke, ctx) {
    const labeling = await ctx.labelingOf(stroke.viewId);
    if (labeling === null) return { say: noLabeling('cut') };
    if (labeling.runKey === null) return { say: notRefinable(labeling.name) };
    const query = new StrokeBandHitTest({ projected: stroke.projected, points: stroke.points, band: CUT_BAND_PX });
    await prepareInSlices(query, { signal: ctx.signal });
    const sides = cutSides(labeling, query.sides());
    if (sides === null) return { say: cutMissed(null) };
    const category = String(labeling.categories[sides.code]);
    if (sides.left.length === 0 || sides.right.length === 0) return { say: cutMissed(category) };
    const what = `splits ${category} between the two sides of the line`;
    const asked = cutStep(ctx.method, ctx.options, ctx.draft(), { field: labeling.runKey, category, value: ctx.method.options.entry(ctx.options.each).default });
    ctx.say(searching(what));
    const answer = await ctx.search(asked.params, { ladder: CUT_LADDER, refine: CUT_REFINE_RUNGS, share: CUT_CLEAN_SHARE, sides: { left: sides.left, right: sides.right } });
    if (answer.found === null) return { say: noneFound(what, CUT_LADDER, CUT_CLEAN_SHARE, 'side'), rungs: answer.rungs };
    const step = cutStep(ctx.method, ctx.options, ctx.draft(), { field: labeling.runKey, category, value: answer.found });
    return {
      rungs: answer.rungs,
      step: { ...step, view: stroke.viewId, value: answer.found },
      done: outcome => cutDone({ cluster: category, value: answer.found, name: outcome?.name ?? 'the refinement', clusters: outcome?.clusters }),
    };
  },
});

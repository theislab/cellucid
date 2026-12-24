/**
 * @fileoverview The `computed` state domain: which results of computations
 * the open dataset is shown with (clusterings, embeddings, neighbor graphs,
 * scores), each presented by the reader beside what the file stores.
 *
 * Value (`app/compute/computed-value.js`):
 * `{results: MountedResult[], inputs: {[id]: {method, recipe}}}`: each
 * result by the hash of its recipe, with the action that asked for it, the
 * elements it presents (slot, key, digest and what a list needs of each)
 * and its summary, in the order their keys joined; and the recipes of the
 * results those were computed from that are mounted no more. Plain JSON
 * with no array of values and nothing a machine decides (where the bytes
 * are, whether they are in this browser), so two machines hold the same
 * value for the same state.
 *
 * It is put back in two steps (`app/actions/domains.js`, `settle`), because
 * the domains after it name its arrays as stored ones: `restore` adds what
 * the value names to what the reader presents (one mount; the data mapping,
 * the views, the colorings and the filters put back next find every array
 * they name), and `settle`, once they are back, drops what the value does
 * not name (a second mount). Between the two `capture()` already answers
 * the value put back. Neither computes: a result this browser does not
 * hold is presented all the same, and is made when its values are first
 * read (`app/compute/computed-data.js`).
 *
 * A step is compared by the result it made and the results it was computed
 * from (`partMade`, `partRead`, `part`), not by the whole value: a result
 * stays looked at while it is mounted, whatever was computed since. A step
 * of any action whose parameters name a computed array (`holds`: a coloring
 * by a computed column, a mapping set to a computed graph) reads what is
 * under that key, and is out of date once another array is, or none.
 *
 * @module app/state/domains/computed
 */

import { formatCountOf } from '../../../utils/format-units.js';
import { EMPTY_COMPUTED, canonicalComputed, computedHolds, computedPart, computedPartMade, computedPartOver, computedPartRead, describeComputed } from '../../compute/computed-value.js';
import { viewIdsOf } from './view-list.js';

/**
 * @param {{computed: ReturnType<typeof import('../../compute/computed-data.js').createComputedData>, viewer: object}} options
 */
export function createComputedDomain({ computed, viewer }) {
  if (typeof computed?.arrive !== 'function') throw new TypeError('The computed domain needs the page\'s computed data.');
  return {
    capture() {
      return computed.value();
    },
    /**
     * @param {{results: object[], inputs: object}} value
     * @param {{heavy?: *, target?: (domain: string) => *, signal?: AbortSignal|null}} [options]
     */
    async restore(value, { heavy = null, target = () => undefined, signal = null } = {}) {
      const applied = await computed.arrive(value, { signal, heavy });
      // A view that shows an embedding another array is under now reads it again, unless the views put back next
      // move it elsewhere; a coloring is put back by its own domain.
      const views = target('views');
      const ids = viewIdsOf(viewer);
      await computed.follow(applied, {
        signal,
        heavy,
        recolor: false,
        shows: (viewId, ref) => {
          const next = views?.views?.[ids.indexOf(viewId)]?.embedding;
          return next === undefined || next === null || (next.key === ref.key && JSON.stringify(next.columns) === JSON.stringify(ref.columns));
        },
      });
    },
    settle() {
      return computed.settle();
    },
    describe(a, b) {
      return describeComputed(a, b, formatCountOf);
    },
    absent() {
      return EMPTY_COMPUTED;
    },
    canonical: canonicalComputed,
    partMade: computedPartMade,
    partOver: computedPartOver,
    partRead: computedPartRead,
    part: computedPart,
    holds: computedHolds,
  };
}

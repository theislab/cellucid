/**
 * @fileoverview A search: a computation on the queue that answers numbers
 * and records, stores and lands nothing. The plot's Cut and Separate
 * (`ui/gestures/`) ask it for the lowest resolution at which Leiden splits
 * two sides of what it clusters apart cleanly
 * (`numerics/programs/leiden-search.js`), then dispatch the step at that
 * resolution, which computes the clusters again: a step is made from its
 * recipe alone, and replaying it never searches. Agents use the actions
 * instead (`compute.leiden` with `restrict_to` or `resolutions`).
 *
 * A search is planned as a run of the same params is (`resolve.js`
 * `runPlans`), so the graph, the cells, the seed and the categories refined
 * are those of the step it leads to. Its chain is its method's search chain
 * (`kernel.searchChain`, `chain.js` `kernelChain`), its inputs filled by
 * the reader as a run's are (`run.js` `search`), in its turn on the queue
 * with its progress and Cancel (`queue.js`, kind `search`). A run that would
 * compute a step first (no neighbor graph yet) is refused: a gesture
 * starts no step nobody asked for.
 *
 * **The sides** are cells of the view (open positions), the cells of each
 * side the search is computed on (a refinement's: cells of the categories
 * refined); a cell it is not computed on is left out of its side, and a side
 * left with no cell is refused. Each is handed over as scope rows,
 * ascending, each once.
 *
 * @module app/compute/search
 */

import { ActionRefused } from '../actions/dispatcher.js';
import { onAbort } from '../../utils/abort.js';
import { METHODS } from './methods/index.js';
import { priceOfPlans, priceWithOffer } from './price.js';
import { expectedMs } from './price-said.js';

/** What a search is called, in the queue and on its card. */
const SEARCH_TITLE = 'resolution search';

/**
 * @typedef {Object} SearchAsked - What a search looks for (`numerics/programs/leiden-search.js`)
 * @property {ReadonlyArray<number>} ladder - The first ladder's resolutions, rising
 * @property {number} refine - The rungs of the second ladder, inside the bracket (0: none)
 * @property {number} share - The least share of each side its majority label holds for a clean split
 * @property {{left: ArrayLike<number>, right: ArrayLike<number>}} sides - Open cell positions of each side
 */

/**
 * @typedef {Object} SearchAnswer
 * @property {number|null} found - The lowest resolution tested that splits the sides cleanly; null: none does
 * @property {Array<{resolution: number, clusters: number, left: number, right: number, clean: boolean}>} rungs - Each
 *   rung tested, in the order tested: its clusters, the share of each side its majority holds, whether it splits
 */

/**
 * The scope rows of the open cells `cells`, ascending and each once, those
 * the scope does not hold left out: `originals` are the scope's cells
 * (ascending original positions; null: every cell of the file).
 *
 * @param {import('../../data/cell-identity.js').CellIdentity} identity
 * @param {Uint32Array|null} originals
 * @param {ArrayLike<number>} cells
 * @returns {Int32Array}
 */
export function scopeRowsOf(identity, originals, cells) {
  const asOriginals = identity.toOriginal(cells);
  let rows;
  if (originals === null) {
    rows = Int32Array.from(asOriginals);
  } else {
    // Each scope row's open position, turned around: the scope row of each open cell (−1: not in the scope).
    const openOfRow = identity.openPositionsOf(originals);
    const rowOfOpen = new Int32Array(identity.n).fill(-1);
    for (let row = 0; row < openOfRow.length; row++) if (openOfRow[row] >= 0) rowOfOpen[openOfRow[row]] = row;
    rows = Int32Array.from(cells, cell => rowOfOpen[cell]);
  }
  const sorted = rows.filter(row => row >= 0).sort();
  return sorted.filter((row, at) => at === 0 || row !== sorted[at - 1]);
}

/**
 * @param {{
 *   queue: ReturnType<typeof import('./queue.js').createComputeQueue>,
 *   resolver: ReturnType<typeof import('./resolve.js').createResolver>,
 *   state: {cellIdentity: import('../../data/cell-identity.js').CellIdentity},
 *   run: {search: (ticket: Object, planOf: (signal: AbortSignal) => Promise<Object>, signal: AbortSignal) => Promise<SearchAnswer>},
 * }} owners - `run`: what plans and computes a search on its ticket (`run.js` `createComputeRun`)
 */
export function createComputeSearch({ queue, resolver, state, run }) {
  /** The method whose action is `type` and whose kernel searches. */
  function searchingMethod(type) {
    const method = METHODS.find(each => each.action === type);
    if (method === undefined) throw new RangeError(`"${type}" is no method's action.`);
    if (typeof method.kernel.searchChain !== 'function') throw new RangeError(`${method.title} has no search.`);
    return method;
  }

  /**
   * The plan of a search of `method` at `params` (a run's, the step's own
   * last): refused where the run computes a step first, or a side holds no
   * cell of its scope.
   */
  async function searchPlan(method, params, { ladder, refine, share, sides }, { signal, pricing }) {
    const plans = await resolver.runPlans(method, { ...method.options.defaults(), ...params }, { signal, pricing });
    const first = plans.slice(0, -1).filter(plan => !plan.reuse);
    // The step it would compute right before (one that needs others computes those in its own run).
    if (first.length > 0) throw new ActionRefused(`Compute ${first[first.length - 1].method.title} first: a search computes nothing before it.`, { code: 'search-needs-first' });
    const plan = plans[plans.length - 1];
    if (plan.sweep !== undefined) throw new ActionRefused('A search looks for one value: it is asked without a list of them.', { code: 'search-list-given' });
    const originals = plan.shape.originals ?? null;
    const left = scopeRowsOf(state.cellIdentity, originals, sides.left);
    const right = scopeRowsOf(state.cellIdentity, originals, sides.right);
    if (left.length === 0 || right.length === 0) throw new ActionRefused('A side holds no cell the search is computed on.', { code: 'search-side-empty' });
    return { ...plan, reuse: false, kept: false, feeds: {}, search: { ladder: [...ladder], refine, share, left, right } };
  }

  return Object.freeze({
    /**
     * What a search would cost here (`price.js` `priceWithOffer`).
     *
     * @param {string} type - The method's action (`compute.leiden`)
     * @param {Object} params - Its options that are not at their default, as the step it leads to takes them
     * @param {SearchAsked} asked
     * @param {{signal?: AbortSignal|null}} [options]
     */
    async price(type, params, asked, { signal = null } = {}) {
      return priceWithOffer([await searchPlan(searchingMethod(type), params, asked, { signal, pricing: true })], { signal });
    },

    /**
     * Search: in its turn on the queue, planned then as the run of `params`
     * would be, computed, and answered. Rejects with the refusal of a
     * search that cannot run here, or with the cancellation where it is
     * stopped (`signal`, or the queue's Cancel).
     *
     * @param {string} type
     * @param {Object} params
     * @param {SearchAsked & {signal?: AbortSignal|null}} asked
     * @returns {Promise<SearchAnswer>}
     */
    async search(type, params, { signal = null, ...asked }) {
      const method = searchingMethod(type);
      const price = await priceOfPlans([await searchPlan(method, params, asked, { signal, pricing: true })], { signal });
      const ticket = queue.join({
        key: null, kind: 'search', method: { id: method.id, title: SEARCH_TITLE, family: method.family }, origin: 'user', price,
        steps: [{ method: method.id, title: SEARCH_TITLE, why: 'asked', ms: expectedMs(price), reuse: false }],
      });
      const unhear = signal === null ? () => {} : onAbort(signal, () => ticket.cancel());
      try {
        await ticket.turn();
        ticket.begin(0);
        // Planned in its turn: what it reads may have changed while it waited.
        const answer = await run.search(ticket, stop => searchPlan(method, params, asked, { signal: stop, pricing: false }), ticket.signal);
        ticket.done(0);
        ticket.end('done');
        return answer;
      } catch (error) {
        ticket.fail(error);
        throw error;
      } finally {
        unhear();
      }
    },
  });
}

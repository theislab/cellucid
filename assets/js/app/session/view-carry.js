/**
 * @fileoverview What a reading of the same dataset with other cells keeps
 * (Open data › Cells to open, `ui/modules/subsample-control.js`
 * `reopenKeeping`, which is also how the `cells` state domain is put back):
 * every state domain but the open cells themselves, captured before the
 * cells are read again and restored after, in domain order, through each
 * domain's owner (`app/state/domains/`). Each value names cells by original
 * position, so it applies to whatever cells are open now. The cells newly
 * open then join what is derived from the file (`app/cell-subset-carry.js`).
 *
 * The cells can be read again while a reading's values are still coming back
 * (a gene of a large atlas read for its coloring). Until a value is back it is
 * the domain's all the same (`actions/domains.js` `owe`), so the newer reading
 * captures it and gives it back on its own cells. The older giving back ends
 * as those are published (`end`); when the open cells grew or were cut in
 * place, the giving back of their kept views carries on with what it left.
 *
 * @module session/view-carry
 */

import { DOMAIN_IDS, PER_VIEW_DOMAINS, domainName } from '../actions/domains.js';
import { beginViewsChange } from '../state/managers/views-change.js';
import { cancel } from '../../utils/abort.js';

/** The domains a reading of other cells keeps (the cells are what changes). */
const CARRIED_DOMAINS = Object.freeze(DOMAIN_IDS.filter(id => id !== 'cells'));

/**
 * The domains given back first (`giveBack`), before any that may read a gene
 * for the new cells (on a large atlas tens of seconds): the fields' lists
 * and the highlights are shown at once. The computed results come before
 * the fields: a name given to numbered clusters holds only where their
 * column is known to show those clusters, which it is once its result is
 * back (`state/domains/fields.js` `adoptNumberedGroups`). The highlights
 * come after them: a group is of a category by the name it has now.
 */
const FIRST_DOMAINS = Object.freeze(DOMAIN_IDS.filter(id => ['computed', 'field-overlays', 'highlights'].includes(id)));

/**
 * The domains a kept view's own state is held in (its coloring, filters,
 * cells hidden by hand and camera, and the views themselves): what the open
 * cells grown or cut in place keep of the kept views they retire
 * (`app/open-cells-resize.js`). Their owners capture at once, so they are
 * taken inside the one synchronous step that replaces the cells.
 */
const KEPT_VIEW_DOMAINS = Object.freeze(['views', ...PER_VIEW_DOMAINS]);

/**
 * @param {{domains: ReturnType<typeof import('../actions/domains.js').createDomainRegistry>}} options -
 *   the page's state-domain registry (`getStateDomains()`)
 * @returns {{
 *   capture: () => Promise<Record<string, unknown>>,
 *   captureKeptViews: () => Record<string, unknown>,
 *   giveBack: (carry: Record<string, unknown>, options?: {heavy?: Function|null}) => {first: () => Promise<void>, rest: () => Promise<string[]|null>},
 *   end: () => void,
 *   restore: (carry: Record<string, unknown>, options?: {heavy?: Function|null}) => Promise<string[]|null>,
 * }}
 */
export function createViewCarry({ domains }) {
  if (typeof domains?.owner !== 'function' || typeof domains.owe !== 'function') throw new TypeError('The view carry needs the state-domain registry.');
  /**
   * @typedef {{stop: AbortController, waiting: Map<string, {value: unknown, release: () => void}>, next: Giving|null, over: Promise<boolean>, end: (whole: boolean) => void}} Giving
   *   A giving back: what stops it, the values not back yet by domain, the one that
   *   carries on with them, and whether every value is back once it is over
   */
  /** The one under way. @type {Giving|null} */
  let giving = null;

  /**
   * Give the carried values back to the dataset read again, in domain
   * order, in two parts: `first` (`FIRST_DOMAINS`), then `rest`. Each
   * domain is put back on its own: one the new reading cannot take (a filter
   * on a category none of its cells has) is skipped and named, the others are
   * put back. Each owner is given the other values carried (`target`) and
   * `heavy` (an action's `ctx.heavy`: heavy work a restore finds, the cells'
   * totals of normalized values, is asked for).
   *
   * Once every domain is back, the owners that keep something until then
   * are settled (`actions/domains.js` `settle`), as after a move of the
   * history: the computed data presents the carried results alone again,
   * and lets go of this restore's `heavy`, which is asked about nothing a
   * later read has made.
   *
   * One still under way stops, and its values not back yet are given back
   * with these.
   *
   * @param {Record<string, unknown>} carry
   * @param {{heavy?: ((estimate: Object) => Promise<void>)|null}} [options]
   * @returns {{first: () => Promise<void>, rest: () => Promise<string[]|null>}}
   *   `rest` resolves to the parts, of both, that could not be kept, and why,
   *   once every value is back; to null when other cells or another dataset
   *   were shown before that (`end`)
   */
  function giveBack(carry, { heavy = null } = {}) {
    const failures = [];
    const restored = [];
    const values = new Map([...(giving?.waiting ?? [])].map(([id, { value }]) => [id, value]));
    for (const [id, value] of Object.entries(carry)) values.set(id, value);
    const waiting = new Map([...values].map(([id, value]) => [id, { value, release: domains.owe(id, value) }]));
    let end = /** @type {Giving['end']} */ (() => {});
    const over = new Promise(resolve => { end = resolve; });
    /** @type {Giving} */
    const own = { stop: new AbortController(), waiting, next: null, over, end };
    if (giving !== null) {
      giving.next = own;
      cancel(giving.stop, 'superseded', 'Newer values are given back.');
    }
    giving = own;
    const { signal } = own.stop;
    const target = id => values.get(id);
    async function putBack(ids) {
      for (const id of ids) {
        if (!values.has(id) || signal.aborted) continue;
        try {
          await domains.owner(id).restore(values.get(id), { signal, heavy, target });
          restored.push(id);
        } catch (error) {
          failures.push(`${domainName(id).toLowerCase()}: ${error instanceof Error ? error.message : String(error)}`);
        }
        if (signal.aborted) return;
        waiting.get(id).release();
        waiting.delete(id);
      }
    }
    return {
      async first() {
        const endViewsChange = beginViewsChange();
        try {
          await putBack(FIRST_DOMAINS);
        } finally {
          endViewsChange();
        }
      },
      async rest() {
        const endViewsChange = beginViewsChange();
        try {
          await putBack(DOMAIN_IDS.filter(id => !FIRST_DOMAINS.includes(id)));
          if (signal.aborted) return own.next !== null && await own.next.over ? [] : null;
          giving = null;
          try {
            await domains.settle(restored);
          } catch (error) {
            failures.push(error instanceof Error ? error.message : String(error));
          }
          end(true);
        } finally {
          endViewsChange();
        }
        return failures;
      },
    };
  }

  return Object.freeze({
    /** Every carried domain's value now. */
    async capture() {
      const carry = {};
      for (const id of CARRIED_DOMAINS) carry[id] = await domains.owner(id).capture();
      return carry;
    },
    /** The kept views' domains' values now, at once (`KEPT_VIEW_DOMAINS`). */
    captureKeptViews() {
      const carry = {};
      for (const id of KEPT_VIEW_DOMAINS) {
        const value = domains.owner(id).capture();
        if (typeof value?.then === 'function') throw new TypeError(`The ${id} domain cannot be captured at once.`);
        carry[id] = value;
      }
      return carry;
    },
    giveBack,
    /** Stop giving back: other cells, whose reading captured what was not back yet, or another dataset are shown now. */
    end() {
      if (giving === null) return;
      cancel(giving.stop, 'closed', 'Other cells or another dataset are shown.');
      for (const { release } of giving.waiting.values()) release();
      giving.end(false);
      giving = null;
    },
    /** Both parts of `giveBack`, one after the other: what `rest` answers. */
    async restore(carry, options) {
      const back = giveBack(carry, options);
      await back.first();
      return back.rest();
    },
  });
}

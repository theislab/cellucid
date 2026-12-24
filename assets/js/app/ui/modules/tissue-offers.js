/**
 * @fileoverview What a file with a tissue offers once it is open, each in one
 * notice whose button does it: to show the tissue, where the file opened on
 * another embedding; and to hide the spots that lie outside the tissue, where
 * the file marks them (Space Ranger's `in_tissue`, 0 for a spot of the grid
 * the tissue does not cover). Both are ordinary steps, and nothing is hidden
 * or shown unasked. A notice goes once what it offers holds.
 *
 * @module ui/modules/tissue-offers
 */

import { notices } from '../../../utils/notices.js';
import { countNoun, formatCount } from '../../../utils/format-units.js';
import { dispatchFromControl } from '../../actions/control-dispatch.js';
import { ofViewInFocus } from '../../actions/targets/views.js';

/** The `obs` column in which Space Ranger's readers mark the spots the tissue covers. */
const IN_TISSUE = 'in_tissue';

/**
 * How many cells the marking puts outside, and the action that hides them;
 * null where it marks none or all, or is no marking of zeros and ones.
 *
 * @param {{kind: string, values?: ArrayLike<number>, codes?: ArrayLike<number>, categories?: ReadonlyArray<string>}} field - loaded
 * @returns {{outside: number, action: [string, object]}|null}
 */
export function outsideTissue({ kind, values, codes, categories }) {
  const field = { source: 'obs', key: IN_TISSUE };
  const zero = kind === 'category' ? categories.findIndex(name => /^(0|false)$/i.test(name)) : 0;
  const cells = kind === 'category' ? codes : values;
  let outside = 0;
  for (let cell = 0; cell < cells.length; cell++) {
    if (cells[cell] === zero) outside += 1;
    else if (kind !== 'category' && cells[cell] !== 1) return null;
  }
  if (outside === 0 || outside === cells.length) return null;
  return {
    outside,
    action: kind === 'category'
      ? ['filter.category.visibility', { field, categories: [categories[zero]], visible: false }]
      : ['filter.continuous.range', { field, min: 1, max: 1 }],
  };
}

/**
 * @param {object} options
 * @param {import('../../state/core/data-state.js').DataState} options.state
 * @param {object} options.viewer names the views (`app/actions/targets/views.js`)
 */
export function initTissueOffers({ state, viewer }) {
  let destroyed = false;
  /** The dataset the offers are of, and whether its spots were looked at. */
  let dataset = { mapping: null, looked: true };
  /** @type {{show: string|null, hide: string|null}} */
  const cards = { show: null, hide: null };

  const tissueShown = () => state.getViewTissue(state.getActiveViewId()) !== null;
  const isFiltered = () => state.getActiveFiltersStructured().some(filter => filter.source === 'obs' && filter.fieldKey === IN_TISSUE);

  function withdraw(card) {
    if (cards[card] !== null && notices.hasNotification(cards[card])) notices.dismiss(cards[card]);
    cards[card] = null;
  }

  function offer(card, message, label, [type, params], failure) {
    withdraw(card);
    cards[card] = notices.info(message, {
      category: 'data',
      duration: 0,
      action: { label, run: () => { void dispatchFromControl(type, params, { failure, category: 'data' }); } },
    });
  }

  async function lookAtSpots() {
    const own = dataset;
    if (own.looked || !tissueShown()) return;
    own.looked = true;
    const index = state.getFields().findIndex(field => field.key === IN_TISSUE && field._isDeleted !== true);
    if (index < 0) return;
    const found = outsideTissue(await state.ensureFieldLoaded(index, { silent: true }));
    if (found === null || destroyed || own !== dataset || isFiltered()) return;
    offer('hide', `${formatCount(found.outside)} ${countNoun(found.outside, 'spot lies', 'spots lie')} outside the tissue.`, 'Hide them', found.action, 'Could not hide the spots outside the tissue');
  }

  function follow() {
    if (destroyed) return;
    if (tissueShown()) withdraw('show');
    lookAtSpots().catch(error => {
      if (!destroyed) console.warn(`[tissue] obs['${IN_TISSUE}'] could not be read.`, error);
    });
  }

  function onFiltered() {
    if (!destroyed && cards.hide !== null && isFiltered()) withdraw('hide');
  }

  const unsubscribes = [state.on('view:representation-changed', follow), state.on('visibility:changed', onFiltered)];

  return {
    /** A dataset (or none) was published: what is offered is of it alone. */
    datasetPublished() {
      if (destroyed) return;
      const mapping = state.getDataMapping();
      // The dataset read again, on more or fewer of its cells, keeps its mapping.
      if (mapping !== null && mapping === dataset.mapping) return;
      withdraw('show');
      withdraw('hide');
      dataset = { mapping, looked: mapping === null };
      if (mapping === null) return;
      const tissue = tissueShown() ? undefined : state.getEnabledRepresentations().find(({ layoutKey }) => state.getTissue(layoutKey) !== null);
      if (tissue !== undefined) {
        const { key, columns } = tissue.ref;
        offer('show', `This file has tissue coordinates: '${key}'.`, 'Show tissue',
          ['view.embedding.set', ofViewInFocus(viewer, { embedding: { key, columns: [...columns] } })], 'Could not show the tissue');
      }
      follow();
    },
    destroy() {
      if (destroyed) return;
      destroyed = true;
      withdraw('show');
      withdraw('hide');
      for (const unsubscribe of unsubscribes) unsubscribe();
    },
  };
}

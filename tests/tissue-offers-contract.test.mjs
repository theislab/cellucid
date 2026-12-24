/**
 * What a file with a tissue offers once it is open
 * (`app/ui/modules/tissue-offers.js`): the tissue, where another embedding is
 * shown, and to hide the spots outside it, where the file marks them; each
 * once, done by its button as the action a person's own control dispatches,
 * and gone once it holds.
 */
import assert from 'node:assert/strict';
import test from 'node:test';

import { getActions } from '../assets/js/app/actions/index.js';
import { initTissueOffers, outsideTissue } from '../assets/js/app/ui/modules/tissue-offers.js';
import { recordNotices } from './helpers/recorded-notices.mjs';

test('the spots outside are counted where the column marks them, whichever way it is stored', () => {
  assert.deepEqual(outsideTissue({ kind: 'continuous', values: Float32Array.of(1, 0, 0, 1) }), {
    outside: 2, action: ['filter.continuous.range', { field: { source: 'obs', key: 'in_tissue' }, min: 1, max: 1 }],
  });
  for (const categories of [['False', 'True'], ['0', '1']]) {
    assert.deepEqual(outsideTissue({ kind: 'category', codes: Uint8Array.of(1, 0, 1), categories }), {
      outside: 1, action: ['filter.category.visibility', { field: { source: 'obs', key: 'in_tissue' }, categories: [categories[0]], visible: false }],
    });
  }
  for (const values of [[1, 1], [0, 0], [0, 1, 2], [0, 0.5], [0, NaN]]) assert.equal(outsideTissue({ kind: 'continuous', values }), null, `${values}`);
  assert.equal(outsideTissue({ kind: 'category', codes: Uint8Array.of(0, 1), categories: ['core', 'edge'] }), null);
});

/** A page of a file with a UMAP and a tissue, `shown` of the two in view. */
function openPage({ shown = 'X_umap', inTissue = [1, 0, 0] } = {}) {
  const cards = new Set();
  let next = 1;
  const said = recordNotices({
    info: () => { const id = `card-${next++}`; cards.add(id); return id; },
    hasNotification: id => cards.has(id),
    dismiss: id => cards.delete(id),
  });
  const listeners = new Map();
  const page = {
    shown, filters: [], mapping: {}, cards, asked: [],
    messages: () => said.filter(([method]) => method === 'info').map(([, message]) => message),
    press: at => said.filter(([method]) => method === 'info')[at][2].action.run(),
    emit: event => { for (const listener of listeners.get(event) ?? []) listener(); },
  };
  const state = {
    on(event, listener) {
      listeners.set(event, [...(listeners.get(event) ?? []), listener]);
      return () => listeners.set(event, listeners.get(event).filter(each => each !== listener));
    },
    getActiveViewId: () => 'live',
    getTissue: layoutKey => (layoutKey === 'spatial' ? { y: 'down', micrometers: null } : null),
    getViewTissue: () => state.getTissue(page.shown),
    getDataMapping: () => page.mapping,
    getEnabledRepresentations: () => ['X_umap', 'spatial'].map(key => ({ layoutKey: key, ref: { key, columns: [0, 1] } })),
    getFields: () => [{ key: 'total_counts' }, ...(inTissue === null ? [] : [{ key: 'in_tissue' }])],
    ensureFieldLoaded: async () => ({ kind: 'continuous', values: Float32Array.from(inTissue) }),
    getActiveFiltersStructured: () => page.filters,
  };
  const offers = initTissueOffers({ state, viewer: { getFocusedViewId: () => 'live', getLiveViewHidden: () => false, getSnapshotViews: () => [] } });
  return { ...page, page, offers };
}
const settled = () => new Promise(resolve => setImmediate(resolve));

test('a file that opens on another embedding offers its tissue, and then the spots outside it', async t => {
  const { page, offers, press, emit, messages } = openPage();
  t.after(() => offers.destroy());
  for (const type of ['view.embedding.set', 'filter.continuous.range']) t.after(getActions().provide(type, params => { page.asked.push([type, params]); return null; }));
  offers.datasetPublished();
  await settled();
  assert.deepEqual(messages(), ["This file has tissue coordinates: 'spatial'."]);
  press(0);
  await getActions().idle();
  assert.deepEqual(page.asked, [['view.embedding.set', { view: 'View 1', embedding: { key: 'spatial', columns: [0, 1] } }]]);

  page.shown = 'spatial';
  emit('view:representation-changed');
  await settled();
  assert.equal(messages().at(-1), '2 spots lie outside the tissue.');
  assert.equal(page.cards.size, 1, 'the tissue is shown, so it is offered no longer');
  press(1);
  await getActions().idle();
  assert.equal(page.asked.at(-1)[0], 'filter.continuous.range');
  page.filters = [{ source: 'obs', fieldKey: 'in_tissue' }];
  emit('visibility:changed');
  assert.equal(page.cards.size, 0, 'the spots are hidden, so it is offered no longer');

  // Once a dataset: not on another look at it, nor when it is read again on other cells.
  page.filters = [];
  emit('view:representation-changed');
  offers.datasetPublished();
  await settled();
  assert.equal(messages().length, 2);
  page.mapping = {};
  offers.datasetPublished();
  await settled();
  assert.equal(messages().at(-1), '2 spots lie outside the tissue.', 'another dataset');
  page.mapping = null;
  offers.datasetPublished();
  assert.equal(page.cards.size, 0, 'no dataset');
});

test('a file that marks no spots, or whose spots are filtered already, offers nothing', async () => {
  for (const [options, filters] of [[{ inTissue: null }, []], [{ inTissue: [1, 1, 1] }, []], [{}, [{ source: 'obs', fieldKey: 'in_tissue' }]]]) {
    const { page, offers, messages } = openPage({ shown: 'spatial', ...options });
    page.filters = filters;
    offers.datasetPublished();
    await settled();
    assert.deepEqual(messages(), []);
    offers.destroy();
  }
});

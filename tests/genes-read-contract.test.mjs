/**
 * The genes a view may hold something of its own on (`state/managers/field/genes-read.js`),
 * on a real DataState of 35,000 genes and four views:
 * - a step of the history, a session's list of what it needs, a filter's move
 *   and a report of what memory holds look at the genes read, never at the
 *   whole list, and so do a gene's coloring and a view that is kept;
 * - what they say is what a look at every gene of every view says;
 * - a gene not read holds nothing in any view, whatever a person did.
 */
import assert from 'node:assert/strict';
import test from 'node:test';

import { DataState } from '../assets/js/app/state/core/data-state.js';
import { createInMemoryDimensionManager } from '../assets/js/data/dimension-manager.js';
import { captureFieldColors, createColorsDomain } from '../assets/js/app/state/domains/colors.js';
import { captureFieldFilter, createFiltersDomain } from '../assets/js/app/state/domains/filters.js';
import { compareRefs } from '../assets/js/app/state/domains/fields.js';
import { collectRequiredFields } from '../assets/js/app/session/session-context.js';
import { genesRead } from '../assets/js/app/state/managers/field/genes-read.js';
import { inactiveFieldBytes } from '../assets/js/app/state/managers/field/residency.js';
import { holdsColorState, holdsFilterState } from '../assets/js/app/utils/view-field-state.js';
import { drawing, WIDE_SEEDS } from './helpers/properties.mjs';
import { recordNotices } from './helpers/recorded-notices.mjs';

const N = 8;
const GENES = 35_000;

/** `field`, whose every read of a property says that gene `index` was looked at. */
function watched(field, index, looked) {
  const look = (method) => (target, ...rest) => { looked.add(index); return Reflect[method](target, ...rest); };
  return new Proxy(field, { get: look('get'), has: look('has'), ownKeys: look('ownKeys'), getOwnPropertyDescriptor: look('getOwnPropertyDescriptor') });
}

/** A state of `count` genes, each on `N` cells, and the genes looked at since `looked` was cleared. */
function openState(count) {
  recordNotices();
  const state = new DataState(null, null);
  const getSnapshotViews = () => [...state.viewContexts.keys()].filter(id => id !== 'live').map(id => ({ id }));
  state.viewer = new Proxy({ getViewLayout: () => ({ mode: 'grid' }), getSnapshotViews }, {
    get: (target, name) => (Object.hasOwn(target, name) ? target[name] : () => {}),
  });
  state.pointCount = N;
  state.dimensionManager = createInMemoryDimensionManager({ positions: new Float32Array(N * 2), dimension: 2 });
  state.activeDimensionLevel = 2;
  state.colorsArray = new Uint8Array(N * 4);
  state.categoryTransparency = new Uint8Array(N).fill(1);
  state.cellVisibilityMask = new Uint8Array(N).fill(1);
  state.obsData = { fields: [{ key: 'score', kind: 'continuous', values: Float32Array.from({ length: N }, (_, cell) => cell), loaded: true }] };
  state.setVarFieldLoader(async field => ({ loaded: true, values: Float32Array.from({ length: N }, (_, cell) => (cell * (1 + (field.at % 4))) % 5) }));
  state.initVarData({ n_points: N, fields: Array.from({ length: count }, (_, at) => ({ key: `G${at}`, kind: 'continuous', path: `var/${at}`, at })) });
  state._resetViewContexts();
  const looked = new Set();
  state.varData.fields.forEach((field, index, fields) => { fields[index] = watched(field, index, looked); });
  return { state, looked };
}

const read = (state, index) => state.ensureVarFieldLoaded(index, { silent: true });

async function colorBy(state, index) {
  await read(state, index);
  state.setActiveVarField(index);
}

async function filterBy(state, index, min, max) {
  await read(state, index);
  state.applyContinuousFilter(state.varData.fields[index], min, max);
}

/** Four views: the live one colored by gene 34,000, each kept one by another gene, two filtered by a gene. */
async function openFourViews() {
  const opened = openState(GENES);
  const { state } = opened;
  await colorBy(state, 34_000);
  await filterBy(state, 12, 1, 3);
  for (const [at, id] of ['a', 'b', 'c'].entries()) {
    keepView(state, id);
    state.setActiveView(id);
    await colorBy(state, 100 + at);
    if (id === 'b') await filterBy(state, 20_000, 0, 2);
    state.setActiveView('live');
  }
  return opened;
}

function keepView(state, id) {
  state.createViewFromSource('live', id);
  state.dimensionManager.copyViewLayout('live', id);
}

const viewsOf = state => [...state.viewContexts].map(([id, view]) => (id === state.activeViewId ? state : view));

/** What one domain captures of every view, each field of every view asked. */
const byEveryField = (state, capture) => viewsOf(state).map(view => [[view.obsData, 'obs'], [view.varData, 'var']]
  .flatMap(([data, source]) => data.fields.map(field => capture(field, source)).filter(entry => entry !== null))
  .sort((a, b) => compareRefs(a.field, b.field)));

test('with 35,000 genes and four views, a step looks at the genes read and no other', async () => {
  const { state, looked } = await openFourViews();
  const filters = createFiltersDomain({ state, viewer: state.viewer });
  const colors = createColorsDomain({ state, viewer: state.viewer });
  // Beside the genes read, the last of the list: the person's own genes would follow it.
  const known = new Set([12, 100, 101, 102, 20_000, 34_000, GENES - 1]);
  // The places of the genes' keys are listed once for all views.
  inactiveFieldBytes(state);
  const steps = {
    'a step of the history': () => { filters.capture(); colors.capture(); },
    'what a session needs': () => { collectRequiredFields(state); },
    'a move of a filter': () => { state.applyContinuousFilter(state.varData.fields[12], 1, 2); },
    'the list of filters': () => { state.getActiveFiltersStructured(); },
    'the legend': () => { state.getLegendModel(state.getActiveField()); },
    'what memory holds': () => { inactiveFieldBytes(state); },
    'coloring by a column': () => { state.setActiveField(0); },
    'coloring by a gene': () => { state.setActiveVarField(34_000); },
    'keeping a view': () => { keepView(state, 'd'); },
    'the kept view': () => { state.setActiveView('d'); state.getVarFields(); state.setActiveView('live'); },
  };
  for (const [name, step] of Object.entries(steps)) {
    looked.clear();
    step();
    assert.deepEqual([...looked].filter(index => !known.has(index)), [], name);
  }
  looked.clear();
  await colorBy(state, 7);
  assert.deepEqual([...looked].filter(index => !known.has(index)), [7], 'a gene read for the first time');

  assert.deepEqual(filters.capture().views, byEveryField(state, captureFieldFilter));
  assert.deepEqual(colors.capture().views, byEveryField(state, captureFieldColors));
  assert.equal(filters.capture().views.flat().length, 6, 'the filter kept with each view, and the one of view b');
});

/** What a person may do next, each with the numbers drawn for it: to a gene of the list, to one deleted from it, or to the views. */
const DEEDS = {
  color: (state, { gene }) => colorBy(state, gene),
  filter: (state, { gene, bound }) => filterBy(state, gene, 0, bound),
  zeroGray: async (state, { gene }) => { await colorBy(state, gene); state.setContinuousZeroGray(gene, true); },
  colormap: async (state, { gene }) => { await colorBy(state, gene); state.setContinuousColormap(gene, 'magma'); },
  rename: (state, { gene }) => { state.renameField('var', gene, `Renamed ${gene}`); },
  copy: (state, { gene }) => state.duplicateField('var', gene),
  remove: (state, { gene }) => { state.deleteField('var', gene); },
};
const DEEDS_FOR_DELETED = { restore: (state, { gene }) => { state.restoreField('var', gene); } };
const DEEDS_FOR_VIEWS = {
  unfilter: (state) => { for (const { id } of state.getActiveFiltersStructured()) state.removeFilter(id); },
  switchOff: (state) => { for (const { id } of state.getActiveFiltersStructured().slice(0, 1)) state.toggleFilterEnabled(id, false); },
  letGo: (state, { gene }) => { state.unloadVarField(gene); },
  keep: (state, { id }) => { if (!state.viewContexts.has(id)) keepView(state, id); },
  drop: (state, { id }) => { if (state.viewContexts.has(id)) { state.setActiveView('live'); state.removeView(id); } },
  focus: (state, { id }) => { state.setActiveView(state.viewContexts.has(id) ? id : 'live'); },
};

test('whatever a person does, the genes read are all that any view colors or filters by', async () => {
  for (let seed = 1; seed <= (WIDE_SEEDS ?? 6); seed++) {
    const rng = drawing(seed);
    const { state } = openState(12);
    const filters = createFiltersDomain({ state, viewer: state.viewer });
    const colors = createColorsDomain({ state, viewer: state.viewer });
    const did = [];
    for (let step = 0; step < 60; step++) {
      const drawn = { gene: rng.below(12), bound: 1 + rng.below(3), id: 'abc'[rng.below(3)] };
      const deeds = Object.entries({ ...(state.varData.fields[drawn.gene]._isDeleted === true ? DEEDS_FOR_DELETED : DEEDS), ...DEEDS_FOR_VIEWS });
      const [name, deed] = deeds[rng.below(deeds.length)];
      did.push(`${name} ${Object.values(drawn).join(' ')}`);
      await deed(state, drawn);
      const says = `seed ${seed}: ${did.join(', ')}`;
      assert.deepEqual(filters.capture().views, byEveryField(state, captureFieldFilter), says);
      assert.deepEqual(colors.capture().views, byEveryField(state, captureFieldColors), says);
      for (const { varData } of viewsOf(state)) {
        const read = new Set(genesRead(varData).map(({ index }) => index));
        varData.fields.forEach((field, index) => {
          if (!read.has(index)) assert.ok(!holdsFilterState(field) && !holdsColorState(field) && field.loaded !== true, `gene ${index} is not noted, ${says}`);
          for (const other of viewsOf(state)) {
            if (other.varData !== varData && read.has(index)) assert.notEqual(other.varData.fields[index], field, `gene ${index} is one object in two views, ${says}`);
          }
        });
      }
    }
  }
});

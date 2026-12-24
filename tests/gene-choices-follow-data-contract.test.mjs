/**
 * What is shown and chosen for genes when the data they are read from changes
 * (another matrix, other gene names, other expression values, what is learnt
 * of a matrix after the first view), on a real DataState with a kept view:
 * - a gene is drawn and its legend written by the matrix mapped, during the
 *   change, after it and after a change that is put back;
 * - what a person set for a gene is carried to its new values or dropped with
 *   a word, an untouched default is never carried as if it were set, and each
 *   view shows exactly the cells of the filters it lists;
 * - what was dropped is the same for the change's answer and the person, and a
 *   state put back says nothing;
 * - the column the file names as its cells' totals is looked through once for
 *   every gene drawn over it, and again when its values are other ones.
 */
import assert from 'node:assert/strict';
import test from 'node:test';

import { DataState } from '../assets/js/app/state/core/data-state.js';
import { createInMemoryDimensionManager } from '../assets/js/data/dimension-manager.js';
import { assembleAnnDataCandidates, describeAnnDataProbes } from '../assets/js/data/data-mapping-candidates.js';
import { FIXED_TARGET } from '../assets/js/data/expression-transform.js';
import { createMappingLayoutProvider } from '../assets/js/app/state/managers/mapping-manager.js';
import { droppedChoicesWords } from '../assets/js/app/state/managers/carried-choices.js';
import { getActionCatalog, getActions } from '../assets/js/app/actions/index.js';
import { installFieldActions } from '../assets/js/app/state/actions/field-actions.js';
import { createColorsDomain } from '../assets/js/app/state/domains/colors.js';
import { captureViewFilters, createFiltersDomain } from '../assets/js/app/state/domains/filters.js';
import { createMappingDomain } from '../assets/js/app/state/domains/mapping.js';
import { NEUTRAL_GRAY_UINT8 } from '../assets/js/rendering/neutral-gray.js';
import { mappingProbes } from './helpers/anndata-mapping-mocks.mjs';
import { recordNotices } from './helpers/recorded-notices.mjs';

const N = 4;
const UMAP = Object.freeze({ key: 'X_umap', columns: [0, 1] });
/** Each matrix's genes by name: X and the layers on one axis, raw on its own. */
const VALUES = {
  X: { A: [0, 0.5, 1, 2], B: [0, -1, -1, 0], C: [1, 2, 3, 4] },
  'layer:counts': { A: [0, 1, 3, 7], B: [0, 1, 1, 0], C: [2, 4, 6, 9] },
  'layer:spliced': { A: [0, 1, 2, 9], B: [0, 2, 1, 0], C: [2, 3, 6, 12] },
  raw: { C: [5, 1, 7, 2], A: [0, 4, 2, 6] },
};

/** What the person is told, from the last state opened on. */
let said = [];

const listOf = keys => ({ n_points: N, fields: keys.map((key, index) => ({ key, kind: 'continuous', path: `var/${index}` })) });

/** A matrix's genes, named by the index or by the column `symbol` (as `A1` for `A`). */
function varOf({ expression, geneNames }) {
  const genes = Object.keys(VALUES[expression]);
  const load = async field => ({ loaded: true, values: Float32Array.from(Object.values(VALUES[expression])[Number(field.path.slice(4))]) });
  load.storedTotals = () => null;
  load.resized = () => load;
  return { geneList: listOf(geneNames === 'index' ? genes : genes.map(gene => `${gene}1`)), varFieldLoader: load };
}

/** What the file offers, with whether X, the layers and raw hold counts (undefined: not read yet). */
function catalogOf(holds = { X: false, counts: true, spliced: true, raw: true }) {
  const probes = mappingProbes({ nObs: N, nVars: 3, obsm: { X_umap: 2 }, hasX: true });
  probes.X = { ...probes.X, counts: holds.X };
  probes.varColumns = [{ key: 'symbol', dtype: 'object' }];
  probes.raw = { nVars: 2, X: { storage: 'dense', dtype: 'float32', counts: holds.raw }, varColumns: [] };
  probes.layers = ['counts', 'spliced'].map(key => ({ key, storage: 'dense', shape: [N, 3], dtype: 'float32', numeric: true, nnz: null, counts: holds[key] }));
  return assembleAnnDataCandidates(describeAnnDataProbes(probes), { slots: { '1d': null, '2d': UMAP, '3d': null }, guessed: [] });
}

/** `closes`: how many analysis results another matrix or other gene names close. */
function openState(expression, catalog = catalogOf(), closes = 0) {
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
  state.obsData = { fields: [{ key: 'score', kind: 'continuous', values: Float32Array.of(1, 2, 3, 4), loaded: true }] };
  state.dataMapping = Object.freeze({
    kind: 'anndata', embeddings: { enabled: [UMAP], defaults: { '1d': null, '2d': UMAP, '3d': null } }, knn: null,
    geneNames: 'index', expression, log1p: {}, highlyVariable: null, latent: null, vectorFields: [],
  });
  state._mappingCandidates = catalog;
  state._mappingOrigin = 'default';
  const genes = varOf(state.dataMapping);
  state.setVarFieldLoader(genes.varFieldLoader);
  state.initVarData(genes.geneList);
  state._resetViewContexts();
  state.dimensionManager.registerLayouts([{ layoutKey: 'X_umap', dimension: 2, label: 'X_umap', path: 'obsm/0/0-1', provenance: UMAP, origin: 'identity' }]);
  state.dimensionManager.setLayoutProvider(createMappingLayoutProvider(catalog));
  state.dimensionManager.setViewLayout('live', 'X_umap');
  state.mappingVarLoaderOf = async mapping => varOf(mapping);
  state.setMappingRuntime({ resetGeneAnalysis: () => closes, getBaseUrl: () => 'x/', createVectorFieldManager: () => null, getConnectivityGraph: () => null, replaceConnectivityGraph: () => {} });
  said = recordNotices();
  return state;
}

const indexOf = (state, gene) => state.varData.fields.findIndex(field => field.key === gene);

async function colorBy(state, gene) {
  await state.ensureVarFieldLoaded(indexOf(state, gene), { silent: true });
  state.setActiveVarField(indexOf(state, gene));
}

async function filterBy(state, gene, min, max) {
  await state.ensureVarFieldLoaded(indexOf(state, gene), { silent: true });
  state.applyContinuousFilter(state.varData.fields[indexOf(state, gene)], min, max);
}

const mapTo = (state, changes, options = {}) => state.applyDataMapping({ ...state.getDataMapping(), ...changes }, { origin: 'user', ...options });

function keepView(state) {
  state.createViewFromSource('live', 'snap_1');
  state.dimensionManager.copyViewLayout('live', 'snap_1');
}

/** Whether each view draws the gene's zero (its first cell) gray, and what its legend says of it and of the scale. */
function zeros(state) {
  const views = [];
  const focused = state.activeViewId;
  for (const viewId of [...state.viewContexts.keys()]) {
    state.setActiveView(viewId);
    const legend = state.getLegendModel(state.getActiveField());
    views.push({ drawn: state.colorsArray[0] === NEUTRAL_GRAY_UINT8, said: legend.zeroGray.drawn, raw: legend.rawCounts, log: legend.logEnabled });
  }
  state.setActiveView(focused);
  return views;
}

/** Each view's cells shown, and the genes it lists a filter of. */
function filters(state) {
  const focused = state.activeViewId;
  const views = {};
  for (const viewId of [...state.viewContexts.keys()]) {
    state.setActiveView(viewId);
    const listed = captureViewFilters(state).map(entry => entry.field.key);
    views[viewId] = [[...state.categoryTransparency].join(''), ...listed];
    // The cells shown are the ones the filters listed keep.
    state.computeGlobalVisibility();
    assert.equal([...state.categoryTransparency].join(''), views[viewId][0], viewId);
  }
  state.setActiveView(focused);
  return views;
}

const COUNTS = { drawn: true, said: true, raw: true, log: true };
const LOGGED = { drawn: true, said: true, raw: false, log: false };

test('the legend of raw counts offers to normalize by a column named like the cells\' totals once the file says it is, asked when a gene is first shown', async () => {
  for (const [answer, field] of [[{ agrees: true }, 'n_counts'], [{ agrees: false, why: 'short', cells: N, of: N }, null]]) {
    const state = openState('layer:counts');
    state.obsData.fields.push({ key: 'n_counts', kind: 'continuous', values: Float32Array.of(9, 9, 12, 20), loaded: true });
    const asked = [];
    const told = [];
    state.varFieldLoader.namedTotalsAgree = async (gene, key) => { asked.push([gene.key, key]); return answer; };
    const redraw = state.redrawForTotalsKnown.bind(state);
    state.redrawForTotalsKnown = () => { told.push(state.cellTotalsPlan().field); redraw(); };
    state.setActiveField(0);
    state.getLegendModel(state.getActiveField());
    assert.deepEqual(asked, [], 'a cell field\'s legend asks nothing');
    await colorBy(state, 'A');
    assert.equal(state.getLegendModel(state.getActiveField()).normalizeTotals, null, 'nothing is offered before the file has answered');
    await new Promise(resolve => setImmediate(resolve));
    assert.ok(asked.every(each => String(each) === 'A,n_counts') && asked.length > 0);
    assert.ok(told.length > 0 && told.every(each => each === field), 'the legend is told');
    const count = asked.length;
    assert.equal(state.getLegendModel(state.getActiveField()).normalizeTotals, field);
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(asked.length, count, 'answered, it is not asked again');
  }
});

test('the column the file names as its cells\' totals is looked through once, however many genes are drawn over it, and again when its values are other ones', async () => {
  const state = openState('layer:counts');
  state.varFieldLoader.storedTotals = () => new Map([[null, { field: 'total_counts', over: 'all genes' }]]);
  let looks = 0;
  // Its last cell is read by whoever looks through every cell.
  const column = values => new Proxy(Float32Array.from(values), {
    get(target, name) {
      if (name === String(N - 1)) looks++;
      const value = Reflect.get(target, name, target);
      return typeof value === 'function' ? value.bind(target) : value;
    },
  });
  const totals = { key: 'total_counts', kind: 'continuous', values: column([9, 9, 12, 20]), loaded: true };
  state.obsData.fields.push(totals);
  for (let press = 0; press < 10; press++) {
    await colorBy(state, 'ABC'[press % 3]);
    assert.equal(state.getLegendModel(state.getActiveField()).normalizeTotals, 'total_counts');
  }
  for (const log of [false, true]) {
    state.setContinuousLogScale(indexOf(state, 'A'), log);
    assert.equal(state.getLegendModel(state.getActiveField()).normalizeTotals, 'total_counts');
  }
  assert.equal(looks, 1);
  assert.equal((await state.expressionTransformCost({ normalize: true }))?.genes ?? 0, 0);
  assert.deepEqual([...(await state.mappedLibrarySizes()).totals], [9, 9, 12, 20]);
  assert.equal(looks, 2, 'to normalize they are copied, and not looked through again');
  // Read anew with a gap (the cells reopened): it is no source of the totals any more.
  state.resetCellTotals();
  totals.values = column([9, 9, NaN, 20]);
  await colorBy(state, 'A');
  assert.equal(state.getLegendModel(state.getActiveField()).normalizeTotals, null);
});

test('a gene is drawn by the matrix mapped, in every view, and by the one before it when the change is put back', async () => {
  const state = openState('X');
  await colorBy(state, 'A');
  keepView(state);
  assert.deepEqual(zeros(state), [LOGGED, LOGGED]);
  const before = state.getDataMapping();

  // Stopped once the genes are replaced: nothing of the change is left.
  const stop = new AbortController();
  const changes = [];
  const unsubscribe = state.on('var-axis:changed', () => {
    changes.push(state.getLegendModel(state.getActiveField()).rawCounts);
    stop.abort();
  });
  state.on('mapping:changed', ({ mapping }) => changes.push(mapping.expression));
  await assert.rejects(mapTo(state, { expression: 'layer:counts' }, { signal: stop.signal }), { name: 'AbortError' });
  // The legend read as the genes change, and as they are put back, is of the matrix they come from.
  assert.deepEqual(changes, [true, false]);
  assert.equal(state.getDataMapping(), before);
  assert.deepEqual([...state.getActiveField().values], VALUES.X.A);
  assert.deepEqual(zeros(state), [LOGGED, LOGGED]);
  unsubscribe();

  await mapTo(state, { expression: 'layer:counts' });
  assert.deepEqual(zeros(state), [COUNTS, COUNTS]);
  await mapTo(state, { expression: 'X' });
  assert.deepEqual(zeros(state), [LOGGED, LOGGED]);
  assert.deepEqual(changes.slice(2), ['layer:counts', 'X']);
});

test('a gene shown before its matrix is known to hold counts is drawn again once it is', async () => {
  const state = openState('X', catalogOf({}));
  await colorBy(state, 'A');
  keepView(state);
  assert.deepEqual(zeros(state), [LOGGED, LOGGED]);
  const told = [];
  state.on('colors:changed', ({ field }) => told.push(field.key));
  // Known to hold none: what is drawn already, so nothing is drawn again.
  await state.adoptMappingCandidates(catalogOf({ X: false, counts: true, spliced: true }));
  assert.deepEqual(told, []);
  await state.adoptMappingCandidates(catalogOf({ X: true, counts: true, spliced: true }));
  assert.deepEqual(zeros(state), [COUNTS, COUNTS]);
  assert.deepEqual(told, ['A']);

  // Zeros a person colored stay colored: a log scale, which has no color for them, is not put on by itself.
  const chosen = openState('X', catalogOf({}));
  await colorBy(chosen, 'A');
  chosen.setContinuousZeroGray(indexOf(chosen, 'A'), false);
  await chosen.adoptMappingCandidates(catalogOf({ X: true, counts: true, spliced: true }));
  assert.deepEqual(zeros(chosen), [{ drawn: false, said: false, raw: true, log: false }]);
});

test('a copy of a gene of counts is drawn as the gene is', async () => {
  const state = openState('layer:counts');
  await colorBy(state, 'A');
  const { newFieldIndex } = await state.duplicateField('var', indexOf(state, 'A'));
  state.setActiveVarField(newFieldIndex);
  assert.deepEqual(zeros(state), [{ drawn: true, said: true, raw: false, log: true }]);
});

test('a gene only looked at takes its new values whole: no cell is hidden and the colors span them', async () => {
  const state = openState('layer:counts');
  await colorBy(state, 'C');
  const { dropped } = await mapTo(state, { expression: 'layer:spliced' });
  assert.deepEqual(dropped, []);
  assert.deepEqual(filters(state), { live: ['1111'] });
  assert.deepEqual(state.getActiveField()._continuousColorRange, { min: 2, max: 12 });
});

test('a filter stays on its gene in every view, whatever the view is colored by', async () => {
  const state = openState('layer:counts');
  state.setActiveField(0);
  await filterBy(state, 'A', 1, 3);
  keepView(state);
  await colorBy(state, 'B');
  await filterBy(state, 'C', 4, 9);
  assert.deepEqual(filters(state), { live: ['0110', 'A', 'C'], snap_1: ['0110', 'A'] });

  // Another matrix of counts: judged on its values; a bound at the end of the values stays at their end.
  const { dropped } = await mapTo(state, { expression: 'layer:spliced' });
  assert.deepEqual(dropped, []);
  assert.deepEqual(filters(state), { live: ['0010', 'A', 'C'], snap_1: ['0110', 'A'] });
  assert.deepEqual(state.varData.fields[indexOf(state, 'C')]._continuousFilter, { min: 4, max: 12 });

  // Other names for the same genes.
  assert.deepEqual((await mapTo(state, { geneNames: 'column:symbol' })).dropped, []);
  assert.deepEqual(filters(state), { live: ['0010', 'A1', 'C1'], snap_1: ['0110', 'A1'] });
  assert.deepEqual(said, []);
});

test('a filter that cannot be kept is removed in every view, and said once, the same to all', async () => {
  const kept = async () => {
    const state = openState('layer:counts');
    await colorBy(state, 'B');
    await filterBy(state, 'A', 1, 3);
    await filterBy(state, 'B', 1, 1);
    keepView(state);
    state.setActiveField(0);
    return state;
  };
  // The gene list of raw has no B, and its counts have the same units.
  const onRaw = await kept();
  const toRaw = await mapTo(onRaw, { expression: 'raw' });
  assert.deepEqual(toRaw.dropped, [{ gene: 'B', lost: ['coloring', 'filter'], why: 'not-listed' }]);
  assert.deepEqual(filters(onRaw), { live: ['0010', 'A'], snap_1: ['0010', 'A'] });
  assert.equal(onRaw.viewContexts.get('snap_1').activeFieldSource, null);
  assert.deepEqual(said, [['info', `Removed: ${droppedChoicesWords(toRaw.dropped)}.`, { category: 'data' }]]);

  // Log values: a range of counts says nothing of them.
  const everywhere = [
    { gene: 'A', lost: ['filter'], why: 'values' },
    { gene: 'B', lost: ['filter'], why: 'values' },
  ];
  const onLog = await kept();
  assert.deepEqual((await mapTo(onLog, { expression: 'X' })).dropped, everywhere);
  assert.deepEqual(filters(onLog), { live: ['1111'], snap_1: ['1111'] });
  assert.equal(said.length, 1);

  // The same matrix in log1p.
  const transformed = await kept();
  const changed = await transformed.setExpressionTransform({ normalize: false, log1p: true, target: FIXED_TARGET, proteins: 'raw' });
  assert.deepEqual(changed.dropped, everywhere);
  assert.deepEqual(filters(transformed), { live: ['1111'], snap_1: ['1111'] });
  assert.equal(said.length, 1);

  // A state put back says nothing: its own filters follow.
  const restored = await kept();
  assert.deepEqual((await mapTo(restored, { expression: 'X' }, { origin: 'session' })).dropped, everywhere);
  await restored.setExpressionTransform({ normalize: false, log1p: true, target: FIXED_TARGET, proteins: 'raw' }, { origin: 'session' });
  assert.deepEqual(said, []);
});

test('a change that closes analysis results says how many in the line the person reads, its step and its answer say it too, and undoing it says nothing', async t => {
  for (const [closes, words] of [[1, '1 analysis result closed; Undo brings it back.'], [3, '3 analysis results closed; Undo brings them back.']]) {
    const state = openState('layer:counts', catalogOf(), closes);
    const remove = installFieldActions({ state });
    t.after(remove);
    const { outcome } = await getActions().dispatch('mapping.set', { expression: 'X' });
    assert.deepEqual([outcome.closed_results, said], [closes, [['info', words, { category: 'data' }]]]);
    assert.ok(getActionCatalog().get('mapping.set').sentence({ expression: 'X' }, outcome).endsWith(`; closed ${words.split(' closed')[0]}`));
    assert.equal((await mapTo(state, { expression: 'layer:counts' }, { origin: 'session' })).closed, closes);
    assert.equal(said.length, 1);
    remove();
  }
  // Beside what was set for genes: one line. The genes kept in other values close none.
  const state = openState('layer:counts', catalogOf(), 2);
  await filterBy(state, 'A', 1, 3);
  const { dropped } = await mapTo(state, { expression: 'X' });
  assert.deepEqual(said, [['info', `Removed: ${droppedChoicesWords(dropped)}. 2 analysis results closed; Undo brings them back.`, { category: 'data' }]]);
});

test('an action answers what it removed in the words the person reads, its step says it, and undoing it brings all of it back', async t => {
  const state = openState('layer:counts');
  await filterBy(state, 'A', 1, 3);
  await colorBy(state, 'B');
  keepView(state);
  state.setContinuousColormap(indexOf(state, 'B'), 'magma');
  t.after(installFieldActions({ state }));
  const dispatch = (type, params) => getActions().dispatch(type, params);
  const refreshUi = () => {};
  const domains = [createMappingDomain, createFiltersDomain, createColorsDomain].map(create => create({ state, viewer: state.viewer, refreshUi }));
  const before = domains.map(domain => domain.capture());
  const shown = filters(state);

  for (const [type, params] of [['mapping.set', { expression: 'X' }], ['expression.transform.set', { log1p: true }]]) {
    said = recordNotices();
    const { outcome } = await dispatch(type, params);
    assert.equal(outcome.dropped, droppedChoicesWords([{ gene: 'A', lost: ['filter'], why: 'values' }]), type);
    assert.deepEqual(said, [['info', `Removed: ${outcome.dropped}.`, { category: 'data' }]], type);
    assert.ok(getActionCatalog().get(type).sentence(params, outcome).endsWith(`; removed ${outcome.dropped}`), type);
    assert.deepEqual(filters(state), { live: ['1111'], snap_1: ['1111'] }, type);

    // Undone: each part of the state is put back in turn, and nothing is said of what it brings back.
    said = recordNotices();
    if (type === 'expression.transform.set') await state.setExpressionTransform({ normalize: false, log1p: false, target: FIXED_TARGET, proteins: 'raw' }, { origin: 'session' });
    for (const [index, domain] of domains.entries()) await domain.restore(before[index], {});
    assert.deepEqual(domains.map(domain => domain.capture()), before, type);
    assert.deepEqual(filters(state), shown, type);
    assert.deepEqual(said, [], type);
  }

  // Refused by its own rule, with nothing changed.
  await dispatch('mapping.set', { expression: 'X' });
  for (const params of [{ log1p: true }, { target: 'median' }]) {
    await assert.rejects(dispatch('expression.transform.set', params), { code: 'expression-values-not-offered' });
  }
});

/** Everything a person sets on a gene: how, the field's own record of it, and what it is called when it is dropped. */
const SETTINGS = {
  _colormapId: { set: (state, index) => state.setContinuousColormap(index, 'magma'), value: 'magma', called: null },
  _zeroGray: { set: (state, index) => state.setContinuousZeroGray(index, false), value: false, called: null },
  _useFilterColorRange: { set: (state, index) => state.setContinuousColorRescale(index, false), value: false, called: null },
  _useLogScale: { set: (state, index) => state.setContinuousLogScale(index, false), value: false, called: null },
  _continuousColorRange: { set: (state, index) => state.setContinuousColorRange(index, 3, 5), value: { min: 3, max: 5 }, called: 'color range' },
  _continuousFilter: { set: (state, index) => state.applyContinuousFilter(state.varData.fields[index], 3, 6), value: { min: 3, max: 6 }, called: 'filter' },
  _filterEnabled: {
    set: (state, index) => {
      SETTINGS._continuousFilter.set(state, index);
      state.toggleFilterEnabled(`var-continuous-${index}`, false);
    },
    value: false,
    called: 'filter',
  },
};
/** What a gene's field holds of its values and its reading, no one's choice. */
const DERIVED = ['_continuousStats', '_positiveStats', '_loadingPromise', '_loadingSignal'];

test('what a person set on a gene is carried or dropped with a word, and a default is never carried as if it were set', async () => {
  const untouched = {};
  for (const expression of ['layer:spliced', 'X']) {
    const state = openState(expression);
    await colorBy(state, 'C');
    untouched[expression] = structuredClone({ ...state.getActiveField(), values: null, _loadingPromise: null, _loadingSignal: null });
  }
  const names = new Set(Object.keys(untouched.X).filter(name => name.startsWith('_')));
  for (const [name, { set, value, called }] of Object.entries(SETTINGS)) {
    // Values in the same units: carried, and nothing beside it differs from a gene never touched.
    const same = openState('layer:counts');
    await colorBy(same, 'C');
    set(same, indexOf(same, 'C'));
    for (const own of Object.keys(same.getActiveField())) if (own.startsWith('_')) names.add(own);
    assert.deepEqual((await mapTo(same, { expression: 'layer:spliced' })).dropped, [], name);
    assert.deepEqual(same.getActiveField()[name], value, name);

    // Other units: carried, or dropped by its name and at its default again.
    const other = openState('layer:counts');
    await colorBy(other, 'C');
    set(other, indexOf(other, 'C'));
    const { dropped } = await mapTo(other, { expression: 'X' });
    assert.deepEqual(dropped, called === null ? [] : [{ gene: 'C', lost: [called], why: 'values' }], name);
    assert.deepEqual(other.getActiveField()[name], called === null ? value : untouched.X[name], name);
  }
  // A setting added to a gene is either in this table or named as derived.
  assert.deepEqual([...names].filter(name => !DERIVED.includes(name)).sort(), Object.keys(SETTINGS).sort());

  // A log scale needs a positive value.
  const state = openState('layer:counts');
  await colorBy(state, 'B');
  state.setContinuousLogScale(indexOf(state, 'B'), true);
  assert.deepEqual((await mapTo(state, { expression: 'X' })).dropped, [{ gene: 'B', lost: ['log scale'], why: 'values' }]);
  assert.equal(state.getActiveField()._useLogScale, undefined);
});

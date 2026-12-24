/**
 * The mapping groups beside the embeddings (`state/managers/mapping-groups.js`),
 * through the real DataState mapping methods and a stand-in for the mapping
 * routes of the dataset base: a group is staged (its data read and checked) before anything is published, then
 * committed in the same transaction as the embeddings, and rolled back with
 * them. A refused choice is marked unusable with its reason and changes
 * nothing.
 */
import assert from 'node:assert/strict';
import test from 'node:test';

import { DimensionManager } from '../assets/js/data/dimension-manager.js';
import {
  MappingLoadError,
  assembleAnnDataCandidates,
  describeAnnDataProbes,
} from '../assets/js/data/data-mapping-candidates.js';
import { createMappingLayoutProvider } from '../assets/js/app/state/managers/mapping-manager.js';
import { installDataMappingMethods } from './helpers/data-mapping-state.mjs';
import { mappingProbes } from './helpers/anndata-mapping-mocks.mjs';
import { getDataSourceManager } from '../assets/js/data/data-source-manager.js';
import { matrixRead } from '../assets/js/app/compute/candidates.js';
import { methodOf } from '../assets/js/app/compute/methods/index.js';
import { cancellationKind, cancelled } from '../assets/js/utils/abort.js';
import { viewsSteady } from '../assets/js/app/state/managers/views-change.js';
import { followGraphics } from '../assets/js/rendering/graphics-return.js';
import { outcomeOf, staysPending } from './helpers/settles.mjs';

const N_OBS = 4;
const DATASET_ID = 'served';
const BASE = `anndata://${DATASET_ID}/`;

function obspProbe(key, shape = [N_OBS, N_OBS]) {
  return { key, storage: 'csr', shape, dtype: 'float32', numeric: true, nnz: 6 };
}

function summary(nEdges) {
  return { n_cells: N_OBS, n_edges: nEdges, max_neighbors: 2 };
}

/**
 * The open AnnData dataset the mapping routes are read from: its graphs
 * answer at `obsp/{p}`, and `distances` is refused as the AnnData adapter
 * refuses a graph that is not symmetric, with a `MappingLoadError`.
 */
function installServer(t) {
  const requested = [];
  const manager = getDataSourceManager();
  const previous = { activeSource: manager.activeSource, activeDatasetId: manager.activeDatasetId };
  t.after(() => {
    manager.activeSource = previous.activeSource;
    manager.activeDatasetId = previous.activeDatasetId;
  });
  const adapter = {
    async getMappedConnectivitySummary(obspIndex) {
      requested.push(`obsp/${obspIndex}`);
      if (obspIndex === 0) return summary(5);
      if (obspIndex === 2) return summary(3);
      if (obspIndex === 1) {
        throw new MappingLoadError(
          'distances',
          'not symmetric — choose a connectivities matrix',
          "obsp['distances'] is not symmetric — choose a connectivities matrix."
        );
      }
      throw new Error(`unexpected graph ${obspIndex}`);
    },
  };
  manager.activeSource = { getType: () => 'anndata', datasetId: DATASET_ID, getAdapter: () => adapter };
  manager.activeDatasetId = DATASET_ID;
  return requested;
}

const UMAP = Object.freeze({ key: 'X_umap', columns: [0, 1] });
const TSNE = Object.freeze({ key: 'X_tsne', columns: [0, 1] });

/** The embeddings group showing `defaultRef` as the 2D default. */
function embeddingsWith(defaultRef) {
  return { enabled: [TSNE, UMAP], defaults: { '1d': null, '2d': defaultRef, '3d': null } };
}

function makeState({ relayoutFails = false, publishFails = false } = {}) {
  const probes = mappingProbes({ nObs: N_OBS, obsm: { X_umap: 2, X_tsne: 2 }, hasX: true });
  probes.obsp = [
    obspProbe('connectivities'),
    obspProbe('distances'),
    obspProbe('scvi_connectivities'),
    obspProbe('X_wrong', [N_OBS, N_OBS + 1]),
  ];
  const candidates = assembleAnnDataCandidates(describeAnnDataProbes(probes), {
    slots: { '1d': null, '2d': UMAP, '3d': null },
    guessed: [],
  });
  const manager = new DimensionManager();
  manager.registerLayouts([{
    layoutKey: 'X_umap',
    dimension: 2,
    label: 'X_umap',
    path: 'obsm/0/0-1',
    provenance: { key: 'X_umap', columns: [0, 1] },
    origin: 'identity',
  }]);
  manager.setLayoutProvider(createMappingLayoutProvider(candidates));
  manager.getPositions = async layoutKey => new Float32Array(N_OBS * manager.getLayout(layoutKey).dimension);

  const graphs = [];
  let graph = { summary: summary(5), url: `${BASE}obsp` };
  const events = [];
  const state = {
    dimensionManager: manager,
    viewContexts: new Map([['live', { id: 'live', followsDefault: true }]]),
    emit(name, payload) {
      events.push([name, payload]);
    },
    getViewLayoutKey(viewId) {
      return manager.getViewLayout(viewId);
    },
    viewFollowsDefault(viewId) {
      return this.viewContexts.get(viewId).followsDefault;
    },
    async setViewRepresentation(viewId, layoutKey, { followsDefault }) {
      if (relayoutFails && layoutKey !== 'X_umap') throw new Error('relayout failed');
      manager.setViewLayout(viewId, layoutKey);
      this.viewContexts.get(viewId).followsDefault = followsDefault;
    },
    // No gene is shown (`gene-choices-follow-data-contract.test.mjs` holds the redraw).
    redrawForCountsKnown() {},
  };
  installDataMappingMethods(state, { mapping: null });
  state.publishDatasetMapping({
    mapping: {
      kind: 'anndata',
      embeddings: embeddingsWith(UMAP),
      knn: 'connectivities',
      geneNames: 'index',
      expression: 'X',
      log1p: {},
      highlyVariable: null,
      latent: null,
      vectorFields: [],
    },
    candidates,
    origin: 'default',
  });
  manager.setViewLayout('live', 'X_umap');
  state.setMappingRuntime({
    getBaseUrl: () => BASE,
    createVectorFieldManager: () => {
      throw new Error('No test here changes the vector fields.');
    },
    resetGeneAnalysis: () => {},
    // As the app's runtime: a graph's count is its summary's (a graph read
    // straight from a file is counted once its edges are read).
    getConnectivityGraph: () => ({ ...graph, edges: graph.summary === null ? null : graph.summary.n_edges }),
    replaceConnectivityGraph(next) {
      if (publishFails && next.summary?.n_edges === 3) throw new Error('graph publication failed');
      graphs.push(next.summary === null ? null : next.summary.n_edges);
      graph = next;
    },
  });
  return { state, manager, graphs, events, currentGraph: () => graph };
}

test('the graph menu lists every obsp matrix, with the reason one cannot be used', () => {
  const { state } = makeState();
  assert.equal(state.canChangeMappingGroup('knn'), true);
  assert.deepEqual(state.getMappingGroupChoices('knn'), [
    { value: null, label: 'None', usable: true, reason: null },
    { value: 'connectivities', label: 'connectivities · sparse 4 × 4', usable: true, reason: null },
    { value: 'distances', label: 'distances · sparse 4 × 4', usable: true, reason: null },
    { value: 'scvi_connectivities', label: 'scvi_connectivities · sparse 4 × 4', usable: true, reason: null },
    { value: 'X_wrong', label: 'X_wrong · sparse 4 × 5', usable: false, reason: 'not square' },
  ]);
  assert.deepEqual(state.getMappingGroupChoices('latent'), [
    { value: null, label: 'None', usable: true, reason: null },
    { value: 'X_umap', label: 'X_umap · 2 columns', usable: true, reason: null },
    { value: 'X_tsne', label: 'X_tsne · 2 columns', usable: true, reason: null },
  ]);
  assert.deepEqual(state.getConnectivityGraphFact(), { edges: 5 });
});

test('a graph is staged, then published in the mapping transaction, and no view is whole meanwhile', async t => {
  const requested = installServer(t);
  const { state, graphs, events, currentGraph } = makeState();
  const whole = [];
  Object.defineProperty(graphs, 'push', {
    configurable: true,
    value(...graph) {
      whole.push(viewsSteady() === null);
      return Array.prototype.push.apply(this, graph);
    },
  });
  const next = { ...state.getDataMapping(), knn: 'scvi_connectivities' };
  assert.equal(state.describeDataMappingRefusal(next), null);
  assert.equal((await state.applyDataMapping(next, { origin: 'user' })).changed, true);
  assert.deepEqual(requested, ['obsp/2']);
  assert.deepEqual(graphs, [3]);
  assert.equal(currentGraph().url, `${BASE}obsp/2`);
  assert.equal(state.getDataMapping().knn, 'scvi_connectivities');
  assert.deepEqual(state.getConnectivityGraphFact(), { edges: 3 });
  assert.deepEqual([whole, viewsSteady()], [[false], null]);
  assert.deepEqual(events.filter(([name]) => name === 'mapping:changed').at(-1), ['mapping:changed', {
    mapping: state.getDataMapping(),
    cause: 'apply',
    origin: 'user',
  }]);

  // None removes the graph without reading anything.
  assert.equal((await state.applyDataMapping({ ...next, knn: null }, { origin: 'user' })).changed, true);
  assert.deepEqual(graphs, [3, null]);
  assert.equal(state.getConnectivityGraphFact(), null);
  assert.equal(requested.length, 1);
});

test('a refused graph changes nothing and stays unusable with its reason', async t => {
  installServer(t);
  const { state, graphs } = makeState();
  const before = state.getDataMapping();
  await assert.rejects(
    state.applyDataMapping({ ...before, knn: 'distances' }, { origin: 'user' }),
    error => error instanceof MappingLoadError && error.key === 'distances'
  );
  assert.deepEqual(graphs, []);
  assert.equal(state.getDataMapping(), before);
  assert.equal(
    state.getMappingChoiceUnusableReason('knn', 'distances'),
    'not symmetric — choose a connectivities matrix'
  );
  assert.deepEqual(
    state.getMappingGroupChoices('knn').find(choice => choice.value === 'distances'),
    {
      value: 'distances',
      label: 'distances · sparse 4 × 4',
      usable: false,
      reason: 'not symmetric — choose a connectivities matrix',
    }
  );
  // Asking again is refused before anything is read.
  assert.equal(
    state.describeDataMappingRefusal({ ...before, knn: 'distances' }),
    "This mapping uses obsp['distances'] as its neighbor graph, which this dataset "
      + 'cannot use (not symmetric — choose a connectivities matrix).'
  );
  assert.equal(
    state.describeMappingChoiceRefusal('knn', 'absent'),
    'this dataset does not have'
  );
  // A new dataset forgets the refusal.
  state.publishDatasetMapping({
    mapping: before,
    candidates: state.getMappingCandidates(),
    origin: 'default',
  });
  assert.equal(state.getMappingChoiceUnusableReason('knn', 'distances'), null);
});

test('a failed embedding relayout publishes no graph', async t => {
  const requested = installServer(t);
  const { state, manager, graphs } = makeState({ relayoutFails: true });
  const before = state.getDataMapping();
  await assert.rejects(
    state.applyDataMapping({
      ...before,
      embeddings: embeddingsWith(TSNE),
      knn: 'scvi_connectivities',
    }, { origin: 'user' }),
    /relayout failed/
  );
  // The graph was staged (read), never published, and the slot is restored.
  assert.deepEqual(requested, ['obsp/2']);
  assert.deepEqual(graphs, []);
  assert.equal(manager.getDefaultLayout(2), 'X_umap');
  assert.equal(state.getDataMapping(), before);
});

test('a failed graph publication restores the embeddings already applied', async t => {
  installServer(t);
  const { state, manager, graphs } = makeState({ publishFails: true });
  const before = state.getDataMapping();
  await assert.rejects(
    state.applyDataMapping({
      ...before,
      embeddings: embeddingsWith(TSNE),
      knn: 'scvi_connectivities',
    }, { origin: 'user' }),
    /graph publication failed/
  );
  assert.deepEqual(graphs, []);
  assert.equal(manager.getDefaultLayout(2), 'X_umap');
  assert.equal(manager.getViewLayout('live'), 'X_umap');
  assert.equal(state.getDataMapping(), before);
});

test('a mapping under way as the graphics are reset is applied once they are back, whichever step they went at', async t => {
  installServer(t);
  const context = { lost: false };
  const graphics = followGraphics(() => context.lost);
  t.after(() => graphics.end());
  /** Lose the graphics once `step` of the commit has run; `changed` counts the steps tried without them. */
  const walk = async (step, finish) => {
    const { state, manager, graphs } = makeState();
    let steps = 0;
    let refused = 0;
    const stepDone = () => {
      if (context.lost) refused += 1;
      if (++steps === step) context.lost = true;
    };
    for (const [owner, name] of [[manager, 'setRepresentations'], [graphs, 'push']]) {
      const own = owner[name];
      owner[name] = function counted(...args) {
        stepDone();
        return own.apply(this, args);
      };
    }
    if (step === 0) context.lost = true;
    const applying = state.applyDataMapping({ ...state.getDataMapping(), embeddings: embeddingsWith(TSNE), knn: 'scvi_connectivities' }, { origin: 'user' });
    if (step < 2) await staysPending(applying);
    finish();
    const { changed } = await applying;
    assert.equal(changed, true);
    assert.equal(refused, 0, `lost after step ${step}: no step is tried without the graphics`);
    assert.deepEqual([...graphs], [3]);
    assert.equal(manager.getViewLayout('live'), 'X_tsne');
    assert.equal(state.getDataMapping().knn, 'scvi_connectivities');
  };
  for (const step of [0, 1, 2]) await walk(step, () => { context.lost = false; graphics.back(); });
});

test('a file without X opens on raw.X, marked guessed until another matrix is chosen', () => {
  const probes = mappingProbes({ nObs: N_OBS, nVars: 3, obsm: { X_umap: 2 }, hasX: false });
  probes.raw = { nVars: 5, X: { storage: 'dense', dtype: 'float32' }, varColumns: [] };
  const candidates = assembleAnnDataCandidates(describeAnnDataProbes(probes), {
    slots: { '1d': null, '2d': { key: 'X_umap', columns: [0, 1] }, '3d': null },
    guessed: [],
  });
  assert.equal(candidates.defaults.expression, 'raw');
  assert.deepEqual(candidates.guessed, ['expression']);
  const state = installDataMappingMethods({ dimensionManager: new DimensionManager() }, {
    mapping: {
      kind: 'anndata',
      embeddings: { '1d': null, '2d': { key: 'X_umap', columns: [0, 1] }, '3d': null },
      knn: null,
      geneNames: 'index',
      expression: 'raw',
      log1p: {},
      highlyVariable: null,
      latent: null,
      vectorFields: [],
    },
    candidates,
  });
  assert.deepEqual(state.getGuessedMappingGroups(), ['expression']);
  assert.equal(state.describeMappingVarCount(state.getDataMapping()), 5);
  state.dataMapping = { ...state.getDataMapping(), expression: null };
  assert.deepEqual(state.getGuessedMappingGroups(), []);
  assert.equal(state.describeMappingVarCount(state.getDataMapping()), 0);
  // A matrix of another file's: not a dataset of no genes, one that cannot count them.
  assert.equal(state.describeMappingVarCount({ ...state.getDataMapping(), expression: 'X', modality: 'RNA' }), null);
  state.getMappingCandidates = () => ({ ...candidates, raw: null });
  assert.equal(state.describeMappingVarCount({ ...state.getDataMapping(), expression: 'raw' }), null);
});

function makeVectorState({ failCommit = false } = {}) {
  const probes = mappingProbes({
    nObs: N_OBS,
    obsm: { X_umap: 2, X_tsne: 2, X_pca: 6, velocity_umap: 2, velocity_pca: 6, drift: 3 },
    hasX: true,
  });
  probes.obsp = [obspProbe('connectivities')];
  const candidates = assembleAnnDataCandidates(describeAnnDataProbes(probes), {
    slots: { '1d': null, '2d': { key: 'X_umap', columns: [0, 1] }, '3d': null },
    guessed: [],
  });
  const created = [];
  const published = [];
  let resets = 0;
  const manager = new DimensionManager();
  manager.registerLayouts([{
    layoutKey: 'X_umap',
    dimension: 2,
    label: 'X_umap',
    path: 'obsm/0/0-1',
    provenance: { key: 'X_umap', columns: [0, 1] },
    origin: 'identity',
  }]);
  manager.setLayoutProvider(createMappingLayoutProvider(candidates));
  const state = {
    dimensionManager: manager,
    viewContexts: new Map(),
    viewer: { resetVectorFieldOverlay: () => { resets += 1; } },
    setVectorFieldManager(vectorManager) {
      if (failCommit && vectorManager.mapping.vectorFields.length > 1) throw new Error('publication failed');
      published.push(vectorManager);
    },
    getViewLayoutKey: viewId => manager.getViewLayout(viewId),
    viewFollowsDefault: () => true,
    async setViewRepresentation() {},
  };
  installDataMappingMethods(state, { mapping: null });
  state.publishDatasetMapping({
    mapping: {
      kind: 'anndata',
      embeddings: { enabled: [UMAP], defaults: { '1d': null, '2d': UMAP, '3d': null } },
      knn: null,
      geneNames: 'index',
      expression: 'X',
      log1p: {},
      highlyVariable: null,
      latent: null,
      vectorFields: [{ key: 'velocity_umap', embedding: UMAP }],
    },
    candidates,
    origin: 'default',
  });
  state.setMappingRuntime({
    getBaseUrl: () => BASE,
    createVectorFieldManager: mapping => {
      const manager = { mapping };
      created.push(manager);
      return manager;
    },
    resetGeneAnalysis: () => {},
    getConnectivityGraph: () => ({ summary: null, url: null }),
    replaceConnectivityGraph: () => {},
  });
  return { state, created, published, resets: () => resets };
}

test('whether a matrix holds counts is not known until the catalog has read its values: nothing is ruled out or said for it meanwhile', () => {
  const { state } = makeState();
  const catalog = (counts, estimated = false) => {
    const probes = mappingProbes({ nObs: N_OBS, obsm: { X_umap: 2, X_tsne: 2 }, hasX: true });
    probes.X = { ...probes.X, counts, estimated };
    return assembleAnnDataCandidates(describeAnnDataProbes(probes), { slots: { '1d': null, '2d': UMAP, '3d': null }, guessed: [] });
  };
  const choiceX = () => state.getMappingGroupChoices('expression').find(choice => choice.value === 'X');
  // A computation's form against the matrix a record reads (`matrixRead`, what the run's plan reads): the
  // deviance models counts.
  const hvg = methodOf('highly-variable-genes');
  const ruledOut = () => hvg.options.refuse('flavor', 'deviance', { ...hvg.options.defaults(), flavor: 'deviance' }, { matrixRead: named => matrixRead(state, named) });
  const seen = () => ({
    choice: choiceX().counts,
    mapped: state.mappingMatrixHoldsCounts(state.dataMapping),
    offered: state.expressionTransformOffer().offered,
    read: matrixRead(state, null),
    ruledOut: ruledOut() !== null,
  });
  // The opening's catalog has read no matrix value.
  const unknown = { label: choiceX().label, offer: state.expressionTransformOffer() };
  assert.deepEqual(seen(), { choice: null, mapped: null, offered: false, read: { key: 'X', counts: null, corrected: false, estimated: false }, ruledOut: false });
  state.adoptMappingCandidates(catalog(true));
  assert.deepEqual(seen(), { choice: true, mapped: true, offered: true, read: { key: 'X', counts: true, corrected: false, estimated: false }, ruledOut: false });
  const counted = choiceX().label;
  // Estimated counts are counts to everything that asks, and said to be estimates.
  state.adoptMappingCandidates(catalog(true, true));
  assert.deepEqual(seen(), { choice: true, mapped: true, offered: true, read: { key: 'X', counts: true, corrected: false, estimated: true }, ruledOut: false });
  assert.equal(choiceX().label, counted);
  state.adoptMappingCandidates(catalog(false));
  assert.deepEqual(seen(), { choice: false, mapped: false, offered: false, read: { key: 'X', counts: false, corrected: false, estimated: false }, ruledOut: true });
  // The menu says counts only where they are known, and not known is said apart from no counts.
  assert.equal(unknown.label, choiceX().label);
  assert.notEqual(counted, choiceX().label);
  assert.notEqual(unknown.offer.reason, state.expressionTransformOffer().reason);
});

test('a completion of the catalog is waited for until it settles, either way: adopted, failed (not known, and why), taken over by a newer one, or ended by another dataset; a wait stops with its signal', async () => {
  const { state } = makeState();
  const catalog = counts => {
    const probes = mappingProbes({ nObs: N_OBS, obsm: { X_umap: 2, X_tsne: 2 }, hasX: true });
    probes.X = { ...probes.X, counts };
    return assembleAnnDataCandidates(describeAnnDataProbes(probes), { slots: { '1d': null, '2d': UMAP, '3d': null }, guessed: [] });
  };
  const counts = () => matrixRead(state, null).counts;
  // None under way: nothing to wait for.
  assert.deepEqual(await outcomeOf(state.whenMappingCompleted()), { value: undefined });

  // Adopted: the wait ends with the completed catalog in place.
  const adopted = state.beginMappingCompletion();
  const first = state.whenMappingCompleted();
  assert.ok(await staysPending(first), 'it waits while the completion is under way');
  adopted.adopt(catalog(true));
  await first;
  assert.equal(counts(), true);
  assert.equal(state.mappingCompletionFailure(), null);

  // Failed: the wait ends, the catalog is as it was, and why is kept until the next completion starts.
  state.adoptMappingCandidates(catalog(undefined));
  const failing = state.beginMappingCompletion();
  const second = state.whenMappingCompleted();
  const error = new Error('unreadable');
  failing.fail(error);
  await second;
  assert.equal(counts(), null);
  assert.equal(state.mappingCompletionFailure().error, error);

  // Taken over by a newer completion: the wait goes on to the newer one; the older one's answer adopts nothing.
  const older = state.beginMappingCompletion();
  assert.equal(state.mappingCompletionFailure(), null, 'a completion started forgets the one before\'s failure');
  const third = state.whenMappingCompleted();
  const newer = state.beginMappingCompletion();
  older.adopt(catalog(false));
  assert.ok(await staysPending(third));
  assert.equal(counts(), null);
  newer.adopt(catalog(true));
  await third;
  assert.equal(counts(), true);

  // Stopped by its signal; ended by another dataset, refused as closed.
  const stopping = new AbortController();
  state.beginMappingCompletion();
  const stopped = outcomeOf(state.whenMappingCompleted(stopping.signal));
  stopping.abort(cancelled('user', 'Stopped.'));
  assert.equal(cancellationKind((await stopped).error), 'user');
  const closed = outcomeOf(state.whenMappingCompleted());
  state.publishDatasetMapping({ mapping: null, candidates: null, origin: null });
  assert.equal(cancellationKind((await closed).error), 'closed');
  assert.deepEqual(await outcomeOf(state.whenMappingCompleted()), { value: undefined });
});

test('vector fields: each embedding lists the arrays that fit it, the ones named for it first', () => {
  const { state } = makeVectorState();
  const mapping = state.getDataMapping();
  assert.equal(state.canChangeMappingGroup('vectorFields'), true);
  const umap = { key: 'X_umap', columns: [0, 1] };
  const pca = { key: 'X_pca', columns: [2, 3] };
  assert.deepEqual(state.getVectorBindingChoices(mapping), [{
    embeddingKey: 'X_umap',
    label: 'X_umap',
    options: [
      { binding: { key: 'velocity_umap', embedding: umap }, label: 'velocity_umap', usable: true, reason: null, suggested: true },
    ],
  }]);
  // A staged embedding is listed too: velocity_pca is read at its columns.
  const staged = {
    ...mapping,
    embeddings: { enabled: [pca, umap], defaults: { '1d': null, '2d': pca, '3d': null } },
  };
  assert.deepEqual(state.getVectorBindingChoices(staged).map(entry => [entry.embeddingKey, entry.options.map(option => [option.label, option.suggested])]), [
    ['X_pca[2,3]', [['velocity_pca', true], ['velocity_umap', false]]],
    ['X_umap', [['velocity_umap', true]]],
  ]);
  // What a computation made is a vector field by what it is, not by its name: a PCA written as `own_pca` is none.
  const named = () => [[...state.getVectorFieldKeys().keys()].sort(), state.getMappingGroupChoices('latent').some(({ value }) => value === 'velocity_pca')];
  assert.deepEqual(named(), [['velocity_pca', 'velocity_umap'], false]);
  state.adoptComputedArrays({ obs: [], obsm: ['velocity_pca'], obsp: [] });
  assert.deepEqual(named(), [['velocity_umap'], true]);
  state.adoptComputedArrays({ obs: [], obsm: ['velocity_pca'], obsp: [], vectors: ['velocity_pca'] });
  assert.deepEqual(named(), [['velocity_pca', 'velocity_umap'], false]);
  // A binding that cannot be drawn is refused by name; drift is 3 wide.
  assert.equal(
    state.describeDataMappingRefusal({
      ...mapping,
      vectorFields: [{ key: 'drift', embedding: umap }],
    }),
    "This mapping uses obsm['drift'] on X_umap[0,1] as its vector fields, which this dataset cannot use "
      + "(obsm['drift'] has 3 columns; it needs 2, or 2 like obsm['X_umap'])."
  );
});

test('vector fields: a new set of bindings replaces the manager in the transaction, and rolls back', async t => {
  const { state, created, published, resets } = makeVectorState();
  const before = state.getDataMapping();
  assert.equal((await state.applyDataMapping({ ...before, vectorFields: [] }, { origin: 'user' })).changed, true);
  // One manager is built for the new bindings and published; the overlay's
  // uploaded vectors are dropped with the old one.
  assert.deepEqual(created.map(manager => manager.mapping.vectorFields), [[]]);
  assert.deepEqual(published, [created[0]]);
  assert.equal(resets(), 1);
  assert.deepEqual(state.getDataMapping().vectorFields, []);

  // A later group that fails puts back a manager for the bindings before.
  installServer(t);
  const failing = makeVectorState();
  failing.state.setMappingRuntime({
    ...failing.state._mappingRuntime,
    replaceConnectivityGraph() {
      throw new Error('graph publication failed');
    },
  });
  const original = failing.state.getDataMapping();
  await assert.rejects(
    failing.state.applyDataMapping({ ...original, vectorFields: [], knn: 'connectivities' }, { origin: 'user' }),
    /graph publication failed/
  );
  assert.equal(failing.state.getDataMapping(), original);
  assert.deepEqual(
    failing.published.map(manager => manager.mapping.vectorFields),
    [[], original.vectorFields]
  );
  assert.equal(failing.resets(), 2);
});

/**
 * A mapping transaction belongs to the dataset it was asked of. The Data
 * mapping panel's Apply reads over the network before it publishes anything,
 * and another dataset can be chosen meanwhile: what the transaction then
 * publishes, records or restores would land in the dataset that replaced
 * the one it was asked of (its graph, gene list and refusals).
 */
function installGatedServer(t) {
  const manager = getDataSourceManager();
  const previous = { activeSource: manager.activeSource, activeDatasetId: manager.activeDatasetId };
  t.after(() => {
    manager.activeSource = previous.activeSource;
    manager.activeDatasetId = previous.activeDatasetId;
  });
  const gates = [];
  const adapter = {
    getMappedConnectivitySummary(obspIndex) {
      return new Promise((resolve, reject) => gates.push({ obspIndex, resolve, reject }));
    },
  };
  manager.activeSource = { getType: () => 'anndata', datasetId: DATASET_ID, getAdapter: () => adapter };
  manager.activeDatasetId = DATASET_ID;
  return gates;
}

async function untilGate(gates) {
  while (gates.length === 0) await new Promise(resolve => setImmediate(resolve));
  return gates.shift();
}

test('a graph read that lands after another dataset is published publishes nothing', async t => {
  const gates = installGatedServer(t);
  const { state, graphs, events } = makeState();
  const before = state.getDataMapping();
  const applying = state.applyDataMapping({ ...before, knn: 'scvi_connectivities' }, { origin: 'user' });
  const gate = await untilGate(gates);
  // Another dataset is published while the graph's summary is read.
  state._datasetGeneration += 1;
  gate.resolve(summary(3));
  await assert.rejects(applying, error => error.name === 'AbortError');
  assert.deepEqual(graphs, []);
  assert.equal(state.getDataMapping(), before);
  assert.deepEqual(events.filter(([name]) => name === 'mapping:changed'), []);
});

test('a graph refusal that lands after another dataset is published is not recorded on it', async t => {
  const gates = installGatedServer(t);
  const { state, graphs } = makeState();
  const before = state.getDataMapping();
  const applying = state.applyDataMapping({ ...before, knn: 'distances' }, { origin: 'user' });
  const gate = await untilGate(gates);
  state._datasetGeneration += 1;
  gate.reject(new MappingLoadError('distances', 'not symmetric', "obsp['distances'] is not symmetric."));
  await assert.rejects(applying, error => error.name === 'AbortError');
  assert.deepEqual(graphs, []);
  assert.equal(
    state.getMappingGroupChoices('knn').find(choice => choice.value === 'distances').usable,
    true
  );
});

test('another dataset published during a view move stops the commit without restoring into it', async t => {
  const gates = installGatedServer(t);
  const { state, manager, graphs, events } = makeState();
  const before = state.getDataMapping();
  const move = state.setViewRepresentation.bind(state);
  const moved = [];
  state.setViewRepresentation = async (viewId, layoutKey, options) => {
    moved.push(layoutKey);
    await move(viewId, layoutKey, options);
    // The view moved; then another dataset is published.
    if (layoutKey === 'X_tsne') state._datasetGeneration += 1;
  };
  const applying = state.applyDataMapping(
    { ...before, embeddings: embeddingsWith(TSNE), knn: 'scvi_connectivities' },
    { origin: 'user' }
  );
  (await untilGate(gates)).resolve(summary(3));
  await assert.rejects(applying, error => error.name === 'AbortError');
  // Neither the graph is published nor the move undone: both belong to the
  // dataset that is gone.
  assert.deepEqual(graphs, []);
  assert.deepEqual(moved, ['X_tsne']);
  assert.equal(manager.getViewLayout('live'), 'X_tsne');
  assert.equal(state.getDataMapping(), before);
  assert.deepEqual(events.filter(([name]) => name === 'mapping:changed'), []);
});

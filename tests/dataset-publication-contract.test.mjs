/**
 * The publication of the runtime the page shows (`app/dataset/publication.js`):
 * what it retires of the dataset shown, and in what order, before anything
 * of the next is published; what it refuses before it retires anything; and
 * what it leaves to the interface's settling. A dataset change's own order
 * (staging, publishing, putting back) is `dataset-reload-outcome.test.mjs`'s.
 */
import assert from 'node:assert/strict';
import test from 'node:test';

import { viewerInNode } from './helpers/viewer-in-node.mjs';

/**
 * The publication of the runtime shown (`app/dataset/publication.js`), made
 * as the start makes it, on the real viewer and state in Node, with the
 * interface, the edges' owner, the analyses and the history recorded:
 * `asked` holds what each was asked, in order, with how many kept views the
 * viewer still had at that moment. `answers` gives what one of them answers
 * (`'interface.settleFieldInteractions': () => promise`); the others answer
 * nothing.
 */
async function publicationInNode(t, { answers = {} } = {}) {
  const node = await viewerInNode(t);
  const { createDataState } = await import('../assets/js/app/state/index.js');
  const { createDatasetPublication } = await import('../assets/js/app/dataset/publication.js');
  const { createLatestDatasetPublicationContinuationOwner } = await import('../assets/js/app/dataset-reload-outcome.js');
  const state = createDataState({ viewer: node.viewer, labelLayer: node.labelLayer });
  const asked = [];
  const keptViews = () => node.viewer.getSnapshotViews().length;
  const recorded = name => new Proxy({}, {
    get: (_target, property) => (typeof property !== 'string' || property === 'then' ? undefined : (...args) => {
      asked.push([`${name}.${property}`, keptViews()]);
      return answers[`${name}.${property}`]?.(...args);
    }),
  });
  const publication = createDatasetPublication({
    state,
    viewer: node.viewer,
    notifications: recorded('notices'),
    statsEl: null,
    datasetPublicationOwner: createLatestDatasetPublicationContinuationOwner(),
    viewerHostSource: null,
    shownAnnDataSource: () => null,
    initializeConnectivityControls: () => recorded('edges'),
    getUi: () => recorded('interface'),
    getDatasetHistories: () => recorded('history'),
    getViewerHostResults: () => null,
    getComparisonModule: () => recorded('analyses'),
    initializePagaOverlayControls: () => recorded('paga'),
    refreshEmptyViewer: () => asked.push(['empty viewer', keptViews()]),
  });
  asked.length = 0;
  return { node, state, publication, asked };
}

test('publishing the empty runtime retires what acts on the cells shown first: the history, the kept views, then the interface and the edges', async t => {
  const { node, publication, asked } = await publicationInNode(t);
  node.publishCells(4, 2);
  node.keepView('Before');
  assert.equal(node.viewer.getSnapshotViews().length, 1);
  const empty = publication.publishEmptyDatasetRuntime();
  assert.equal(empty.isCurrent(), true);
  assert.equal(publication.getActivePublication(), empty);
  // Each with the number of kept views the viewer still had when it was asked.
  assert.deepEqual(asked.map(([name, kept]) => [name, kept]), [
    ['history.retire', 1],
    ['interface.prepareDatasetReplacement', 0],
    ['edges.prepareDatasetReplacement', 0],
    ['paga.publishDataset', 0],
    ['interface.publishCellPresence', 0],
    ['empty viewer', 0],
  ]);
  // The edges and the dataset's controls are synchronized by the interface's settling, never by the
  // publication itself.
  assert.equal(asked.some(([name]) => name === 'edges.synchronizeDatasetPublication' || name === 'interface.refreshDatasetUI'), false);
});

test('a runtime put back onto a publication that is no longer current is refused before anything shown is retired', async t => {
  const { publication, asked } = await publicationInNode(t);
  const first = publication.publishEmptyDatasetRuntime();
  publication.publishEmptyDatasetRuntime();
  asked.length = 0;
  assert.equal(first.isCurrent(), false);
  assert.throws(() => publication.publishEmptyDatasetRuntime({ restorationPublication: first }), /exact current publication/);
  assert.deepEqual(asked, [], 'nothing retired, nothing published');
});

test('a dataset is staged only from a base address that names a folder, never one made into one', async t => {
  const { publication, asked } = await publicationInNode(t);
  for (const baseUrl of ['anndata://next', '', 'anndata://next/obs']) {
    await assert.rejects(publication.stageDatasetRuntime({
      baseUrl, candidateAnnDataBinding: null, datasetSource: {}, expectedIdentityId: 'next', phases: null,
      signal: new AbortController().signal,
    }), /must be a non-empty string ending in "\/"/, baseUrl);
  }
  assert.deepEqual(asked, []);
});

/**
 * A dataset's runtime as `stageDatasetRuntime` stages it, of `cells` cells
 * and no field, gene or graph, its positions held by a dimension manager of
 * its own; `retired` hears when that manager is let go.
 */
async function stagedDataset(cells, retired = () => {}) {
  const { createInMemoryDimensionManager } = await import('../assets/js/data/dimension-manager.js');
  const positions = Float32Array.from({ length: cells * 3 }, (_, index) => Math.sin(index * 12.9898) * 0.999);
  const dimensionManager = createInMemoryDimensionManager({ positions, dimension: 3 });
  const clearCache = dimensionManager.clearCache.bind(dimensionManager);
  dimensionManager.clearCache = () => {
    retired();
    clearCache();
  };
  return {
    runtimeKind: 'dataset',
    baseUrl: 'anndata://staged/',
    positions,
    dimensionManager,
    generation: {
      identity: { id: 'staged', stats: { n_cells: cells, n_genes: 0 }, embeddings: { default_dimension: 3 } },
      obsFields: { fields: [], n_points: cells },
      connectivitySummary: null,
    },
    fieldLoader: null,
    varFieldLoader: null,
    cellIdentity: null,
    cellPriority: null,
    vectorFieldManager: null,
    mapping: { mapping: null, candidates: null, origin: null },
    abstractions: [],
  };
}

const named = asked => asked.map(([name]) => name);

test('a dataset publication settles its interface in order, each owner awaited, and lets the replaced runtime go after', async t => {
  const settling = Promise.withResolvers();
  const resetting = Promise.withResolvers();
  const { publication, asked } = await publicationInNode(t, {
    answers: { 'interface.settleFieldInteractions': () => settling.promise, 'analyses.resetForDatasetReload': () => resetting.promise },
  });
  const events = [];
  publication.commitDatasetRuntimeStage(await stagedDataset(4, () => events.push('first runtime let go')));
  const shown = publication.commitDatasetRuntimeStage(await stagedDataset(6));
  asked.length = 0;
  let outcome = null;
  const settled = publication.synchronizePublishedDatasetUi({ name: 'Staged' }, shown).then(value => { outcome = value; });
  await new Promise(resolve => setImmediate(resolve));
  // The field interactions settle first, and nothing after them begins until they have.
  assert.deepEqual(named(asked), ['interface.settleFieldInteractions']);
  assert.equal(outcome, null);
  settling.resolve();
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(named(asked), ['interface.settleFieldInteractions', 'edges.synchronizeDatasetPublication', 'analyses.resetForDatasetReload']);
  assert.equal(outcome, null, 'the analyses\' reset is awaited');
  assert.deepEqual(events, [], 'the replaced runtime is held until the interface has settled');
  resetting.resolve();
  await settled;
  assert.deepEqual(outcome, { status: 'ready' });
  assert.deepEqual(named(asked).slice(3), ['interface.refreshDatasetUI', 'interface.applyDatasetRenderDefaults']);
  assert.deepEqual(events, ['first runtime let go']);
});

test('a dataset publication a newer one supersedes while its interface settles stops at the next owner: the dataset\'s controls are never refreshed for it', async t => {
  for (const held of ['interface.settleFieldInteractions', 'analyses.resetForDatasetReload']) {
    const holding = Promise.withResolvers();
    const { publication, asked } = await publicationInNode(t, { answers: { [held]: () => holding.promise } });
    const events = [];
    publication.commitDatasetRuntimeStage(await stagedDataset(4, () => events.push('first runtime let go')));
    const shown = publication.commitDatasetRuntimeStage(await stagedDataset(6));
    asked.length = 0;
    const settled = publication.synchronizePublishedDatasetUi({ name: 'Staged' }, shown);
    while (!named(asked).includes(held)) await new Promise(resolve => setImmediate(resolve));
    publication.publishEmptyDatasetRuntime();
    const before = named(asked).length;
    holding.resolve();
    assert.deepEqual(await settled, { status: 'superseded' }, held);
    assert.deepEqual(named(asked).slice(before), [], `${held}: nothing asked after it`);
    assert.equal(named(asked).includes('interface.refreshDatasetUI'), false, held);
    assert.equal(named(asked).includes('notices.error'), false, `${held}: said by nobody`);
    assert.deepEqual(events, ['first runtime let go'], `${held}: the runtime it replaced is let go all the same`);
  }
});

test('an owner of a dataset publication\'s interface that fails late leaves the dataset shown, says so once, and still lets the replaced runtime go', async t => {
  const settling = Promise.withResolvers();
  const failure = new Error('the field selector could not settle');
  const { publication, asked } = await publicationInNode(t, { answers: { 'interface.settleFieldInteractions': () => settling.promise } });
  t.mock.method(console, 'error', () => {});
  const events = [];
  publication.commitDatasetRuntimeStage(await stagedDataset(4, () => events.push('first runtime let go')));
  const shown = publication.commitDatasetRuntimeStage(await stagedDataset(6));
  asked.length = 0;
  let outcome = null;
  const settled = publication.synchronizePublishedDatasetUi({ name: 'Staged' }, shown).then(value => { outcome = value; });
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(outcome, null);
  settling.reject(failure);
  await settled;
  assert.equal(outcome.status, 'ready-ui-error');
  assert.equal(outcome.error, failure);
  assert.equal(shown.isCurrent(), true, 'the dataset stays shown');
  assert.deepEqual(named(asked), ['interface.settleFieldInteractions', 'notices.error']);
  assert.deepEqual(events, ['first runtime let go']);
});

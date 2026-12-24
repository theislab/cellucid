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
  const datasetPublicationOwner = createLatestDatasetPublicationContinuationOwner();
  const publication = createDatasetPublication({
    state,
    viewer: node.viewer,
    notifications: recorded('notices'),
    statsEl: null,
    datasetPublicationOwner,
    viewerHostSource: null,
    shownAnnDataSource: () => null,
    initializeConnectivityControls: () => recorded('edges'),
    getUi: () => recorded('interface'),
    getDatasetHistories: () => recorded('history'),
    getViewCarry: () => recorded('carry'),
    getViewerHostResults: () => null,
    getComparisonModule: () => recorded('analyses'),
    initializePagaOverlayControls: () => recorded('paga'),
    refreshEmptyViewer: () => asked.push(['empty viewer', keptViews()]),
  });
  asked.length = 0;
  return { node, state, publication, asked, datasetPublicationOwner };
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
    ['carry.end', 1],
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
  assert.throws(() => publication.publishEmptyDatasetRuntime({ restorationPublication: first }), { code: 'publication-restoration-current' });
  assert.deepEqual(asked, [], 'nothing retired, nothing published');
});

test('a dataset is staged only from a base address that names a folder, never one made into one', async t => {
  const { publication, asked } = await publicationInNode(t);
  for (const baseUrl of ['anndata://next', '', 'anndata://next/obs']) {
    await assert.rejects(publication.stageDatasetRuntime({
      baseUrl, candidateAnnDataBinding: null, datasetSource: {}, expectedIdentityId: 'next', phases: null,
      signal: new AbortController().signal,
    }), { code: 'dataset-base-url' }, baseUrl);
  }
  assert.deepEqual(asked, []);
});

/**
 * A dataset's runtime as `stageDatasetRuntime` stages it, of `cells` cells
 * and no field, gene (unless `genes`: a gene loader, its list read after the
 * first view) or graph, its positions held by a dimension manager of its own;
 * `retired` hears when that manager is let go.
 */
async function stagedDataset(cells, retired = () => {}, { genes = false } = {}) {
  const { createInMemoryDimensionManager } = await import('../assets/js/data/dimension-manager.js');
  const { DEFAULT_CELL_PRIORITY } = await import('../assets/js/data/cell-priority.js');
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
    varFieldLoader: genes ? () => { throw new Error('no gene is loaded'); } : null,
    cellIdentity: null,
    cellPriority: DEFAULT_CELL_PRIORITY,
    vectorFieldManager: null,
    mapping: { mapping: null, candidates: null, origin: null },
    abstractions: [],
  };
}

const named = asked => asked.map(([name]) => name);

test('a dataset publication settles its interface in order, each owner awaited, and lets the replaced runtime go after', async t => {
  const settling = Promise.withResolvers();
  const resetting = Promise.withResolvers();
  const rereads = [];
  const { publication, asked } = await publicationInNode(t, {
    answers: {
      'interface.settleFieldInteractions': () => settling.promise,
      'analyses.resetForDatasetReload': () => resetting.promise,
      'interface.applyDatasetRenderDefaults': (_cells, _dimension, { reread }) => { rereads.push(reread); },
    },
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
  // What Reset returns to is this dataset's opening, and stays it when the dataset is read again on other cells.
  assert.deepEqual(rereads, [false]);
  await publication.synchronizePublishedDatasetUi({ name: 'Staged' }, publication.commitDatasetRuntimeStage(await stagedDataset(8), { keepHistory: true }), { keepHistory: true });
  assert.deepEqual(rereads, [false, true]);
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

test('the gene list of a dataset shown that cannot be read is said once, with why; one whose read the page\'s leaving stops is said by nobody', async t => {
  const { getDataSourceManager } = await import('../assets/js/data/data-source-manager.js');
  const { cancelled } = await import('../assets/js/utils/abort.js');
  const { publication, asked, state, datasetPublicationOwner } = await publicationInNode(t);
  const errors = t.mock.method(console, 'error', () => {});
  // The gene list is read from the source shown, held until the test answers it.
  const reads = [];
  const manager = getDataSourceManager();
  const previous = { activeSource: manager.activeSource, activeDatasetId: manager.activeDatasetId };
  t.after(() => Object.assign(manager, previous));
  manager.activeSource = { getType: () => 'anndata', datasetId: 'staged', getAdapter: () => ({ getGeneList: () => {
    const read = Promise.withResolvers();
    reads.push(read);
    return read.promise;
  } }) };
  manager.activeDatasetId = 'staged';
  const settled = () => new Promise(resolve => setImmediate(resolve));
  const readAsked = async count => { while (reads.length < count) await settled(); };

  publication.commitDatasetRuntimeStage(await stagedDataset(4, () => {}, { genes: true }));
  await readAsked(1);
  asked.length = 0;
  reads[0].reject(new Error('the var index could not be read'));
  await settled();
  assert.deepEqual(named(asked), ['notices.error']);
  assert.equal(errors.mock.callCount(), 1);
  assert.match(errors.mock.calls[0].arguments[0], /The gene list could not be read: the var index could not be read/);
  assert.match(state.getGeneListFailure().message, /the var index could not be read/);

  // The page is left while the next dataset's gene list is read: the
  // application's teardown retires the publication first (`main.js`), then
  // the reader ends its reads as cancellations.
  publication.commitDatasetRuntimeStage(await stagedDataset(6, () => {}, { genes: true }));
  await readAsked(2);
  asked.length = 0;
  datasetPublicationOwner.retire();
  reads[1].reject(cancelled('page-left', 'The page was left; its AnnData reads were ended.'));
  await settled();
  assert.deepEqual(named(asked), [], 'said by nobody');
  assert.equal(errors.mock.callCount(), 1, 'nothing logged as an error');
  assert.equal(state.getGeneListFailure(), null);
});

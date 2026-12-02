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
 * viewer still had at that moment.
 */
async function publicationInNode(t) {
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
      return undefined;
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

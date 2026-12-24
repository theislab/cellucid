import test from 'node:test';
import assert from 'node:assert/strict';

import { initDatasetControls, NONE_DATASET_VALUE } from '../assets/js/app/ui/modules/dataset-controls.js';
import { DataSourceError, datasetGoneFailure, explainedFailure } from '../assets/js/data/data-source.js';
import { getOpeningProgress } from '../assets/js/data/opening-progress.js';
import { cancelled, isCancellation } from '../assets/js/utils/abort.js';
import { createDeferred, makeHarness, makeIdentity, settleDatasetEvent, sourceListings } from './helpers/dataset-controls-harness.mjs';

function dispatchDatasetSelection(harness, value) {
  harness.select.value = value;
  const listener = harness.select.listeners.get('change');
  assert.equal(typeof listener, 'function');
  listener({ currentTarget: harness.select });
}

/**
 * A person chooses a listed dataset in the picker (its change event); resolves
 * once the work the choice started without waiting on the test has run.
 */
async function chooseDataset(harness, datasetId, sourceType = 'local-demo') {
  const value = `dataset:${sourceType}:${datasetId}`;
  harness.select.value = value;
  assert.equal(harness.select.value, value, `the picker offers ${value}`);
  dispatchDatasetSelection(harness, value);
  await settleDatasetEvent();
}

function captureDatasetUi(harness) {
  return {
    cells: harness.card.cells,
    disabled: harness.select.disabled,
    name: harness.card.name,
    sourceType: harness.card.sourceType,
    state: harness.card.state,
    statuses: harness.statuses.map(status => ({ ...status })),
    value: harness.select.value
  };
}

test('dataset teardown drains a rejected reload without publishing stale UI', async t => {
  const current = makeIdentity('current', 'Current', 12);
  const target = makeIdentity('target', 'Target', 24);
  const harness = makeHarness([
    {
      sourceType: 'local-demo',
      datasets: [current, target],
      error: null
    }
  ]);
  t.after(harness.browser.restore);
  harness.manager.activeDatasetId = current.id;
  harness.manager.activeSourceType = 'local-demo';
  harness.manager.activeMetadata = current;

  const reload = createDeferred();
  const controls = initDatasetControls({
    dom: harness.dom,
    datasetCard: harness.card,
    dataSourceManager: harness.manager,
    datasetChanges: harness.datasetChanges,
    clearDataset: harness.clearDataset,
    resizeOpenCells: async () => ({ inPlace: false }),
    reloadDataset: () => reload.promise,
    callbacks: harness.callbacks
  });
  assert.deepEqual(await controls.catalogReady, { status: 'ready' });

  dispatchDatasetSelection(
    harness,
    'dataset:local-demo:target'
  );
  assert.equal(harness.card.state, 'loading');
  const terminalUi = captureDatasetUi(harness);
  const terminalCallbacks = [...harness.callbackCalls];

  const destroyPromise = controls.destroy();
  assert.equal(controls.destroy(), destroyPromise);
  assert.equal(harness.manager.datasetListeners.length, 0);
  assert.equal(harness.select.listeners.has('change'), false);

  let drained = false;
  void destroyPromise.then(() => {
    drained = true;
  });
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(drained, false);

  reload.reject(new Error('reload rejected after UI disposal'));
  await assert.doesNotReject(destroyPromise);
  assert.equal(drained, true);
  assert.deepEqual(captureDatasetUi(harness), terminalUi);
  assert.deepEqual(harness.callbackCalls, terminalCallbacks);
  assert.equal(harness.select.listeners.has('change'), false, 'a destroyed picker takes no choice');
  await assert.rejects(controls.clearDataset(), { code: 'dataset-controls-destroyed' });
});

test('dataset controls require their exact top-level contract', async () => {
  assert.throws(
    () => initDatasetControls({}),
    { code: 'record-keys' }
  );
});

test('catalog keeps None explicit and distinguishes equal ids across sources', async t => {
  // Two connected catalogs that each hold several datasets are both offered,
  // one group each; the samples step aside while a catalog is connected.
  const first = makeIdentity('shared', 'First', 0);
  const firstOther = makeIdentity('first-other', 'First other', 3);
  const second = makeIdentity('shared', 'Second', 12);
  const secondOther = makeIdentity('second-other', 'Second other', 4);
  const sample = makeIdentity('sample', 'Sample', 5);
  const harness = makeHarness([
    { sourceType: 'local-demo', datasets: [sample], error: null },
    { sourceType: 'link', datasets: [first, firstOther], error: null },
    { sourceType: 'remote', datasets: [second, secondOther], error: null }
  ]);
  t.after(harness.browser.restore);
  const controls = initDatasetControls({
    dom: harness.dom,
    datasetCard: harness.card,
    dataSourceManager: harness.manager,
    datasetChanges: harness.datasetChanges,
    clearDataset: harness.clearDataset,
    resizeOpenCells: async () => ({ inPlace: false }),
    reloadDataset: harness.reloadDataset,
    callbacks: harness.callbacks
  });

  assert.deepEqual(await controls.catalogReady, { status: 'ready' });
  const values = harness.select.options.map(option => option.value);
  assert.deepEqual(values, [
    NONE_DATASET_VALUE,
    'dataset:link:shared',
    'dataset:link:first-other',
    'dataset:remote:shared',
    'dataset:remote:second-other'
  ]);
  assert.equal(values.includes(''), false);
  assert.equal(harness.select.value, NONE_DATASET_VALUE);
  assert.equal(harness.select.disabled, false);
  assert.equal(harness.card.cells, '');
});

test('an empty catalog publishes the exact ready outcome and leaves None usable', async t => {
  const harness = makeHarness([]);
  t.after(harness.browser.restore);
  const controls = initDatasetControls({
    dom: harness.dom,
    datasetCard: harness.card,
    dataSourceManager: harness.manager,
    datasetChanges: harness.datasetChanges,
    clearDataset: harness.clearDataset,
    resizeOpenCells: async () => ({ inPlace: false }),
    reloadDataset: harness.reloadDataset,
    callbacks: harness.callbacks
  });

  const catalogOutcome = await controls.catalogReady;
  assert.deepEqual(catalogOutcome, { status: 'ready' });
  assert.equal(Object.isFrozen(catalogOutcome), true);
  assert.equal(harness.select.disabled, false);
  assert.equal(harness.select.value, NONE_DATASET_VALUE);
  assert.deepEqual(
    harness.select.options.map(option => ({
      disabled: option.disabled,
      text: option.textContent,
      value: option.value
    })),
    [
      {
        disabled: false,
        text: 'None',
        value: NONE_DATASET_VALUE
      },
      {
        disabled: true,
        text: 'No datasets found',
        value: '__catalog_empty__'
      }
    ]
  );
});

test('an older catalog request publishes superseded without disturbing the newer catalog', async t => {
  const metadata = makeIdentity('current', 'Current dataset', 12);
  const catalog = [
    { sourceType: 'local-demo', datasets: [metadata], error: null }
  ];
  const harness = makeHarness(catalog);
  t.after(harness.browser.restore);
  const pendingCatalogs = [];
  harness.manager.getAllDatasets = () => new Promise(resolve => {
    pendingCatalogs.push(resolve);
  }).then(sourceListings);
  const controls = initDatasetControls({
    dom: harness.dom,
    datasetCard: harness.card,
    dataSourceManager: harness.manager,
    datasetChanges: harness.datasetChanges,
    clearDataset: harness.clearDataset,
    resizeOpenCells: async () => ({ inPlace: false }),
    reloadDataset: harness.reloadDataset,
    callbacks: harness.callbacks
  });

  assert.equal(pendingCatalogs.length, 1);
  const newerCatalogTask = controls.populateDatasetDropdown();
  assert.equal(pendingCatalogs.length, 2);
  pendingCatalogs[1](catalog);
  const newerOutcome = await newerCatalogTask;
  assert.deepEqual(newerOutcome, { status: 'ready' });
  assert.equal(Object.isFrozen(newerOutcome), true);
  assert.equal(harness.select.disabled, false);
  assert.deepEqual(
    harness.select.options.map(option => option.value),
    ['__none__', 'dataset:local-demo:current']
  );

  pendingCatalogs[0](catalog);
  const olderOutcome = await controls.catalogReady;
  assert.deepEqual(olderOutcome, { status: 'superseded' });
  assert.equal(Object.isFrozen(olderOutcome), true);
  assert.equal(harness.select.disabled, false);
  assert.deepEqual(
    harness.select.options.map(option => option.value),
    ['__none__', 'dataset:local-demo:current']
  );
});

test('catalog failure remains visible and disables ambiguous selection', async t => {
  const harness = makeHarness(new Error('catalog offline'));
  t.after(harness.browser.restore);
  const controls = initDatasetControls({
    dom: harness.dom,
    datasetCard: harness.card,
    dataSourceManager: harness.manager,
    datasetChanges: harness.datasetChanges,
    clearDataset: harness.clearDataset,
    resizeOpenCells: async () => ({ inPlace: false }),
    reloadDataset: harness.reloadDataset,
    callbacks: harness.callbacks
  });

  const catalogOutcome = await controls.catalogReady;
  assert.equal(catalogOutcome.status, 'failed');
  assert.match(catalogOutcome.error.message, /catalog offline/);
  assert.equal(harness.select.disabled, true);
  assert.equal(harness.select.options.length, 1);
  assert.equal(harness.select.value, '__catalog_error__');
  assert.equal(harness.select.options[0].textContent, 'Dataset list unavailable');
  assert.equal(harness.card.state === 'loading', false);
  // One sentence; the raw error is the notification's Details.
  assert.deepEqual(harness.statuses.at(-1), {
    message: 'The dataset list could not be loaded.',
    isError: true,
    details: 'catalog offline'
  });
});

test('catalog publication replaces an in-flight exact dataset event atomically', async t => {
  const metadata = makeIdentity('in-flight', 'In flight');
  const catalog = [
    { sourceType: 'local-demo', datasets: [metadata], error: null }
  ];
  const harness = makeHarness(catalog);
  t.after(harness.browser.restore);
  let resolveCatalog;
  harness.manager.getAllDatasets = () => new Promise(resolve => {
    resolveCatalog = resolve;
  }).then(sourceListings);
  const controls = initDatasetControls({
    dom: harness.dom,
    datasetCard: harness.card,
    dataSourceManager: harness.manager,
    datasetChanges: harness.datasetChanges,
    clearDataset: harness.clearDataset,
    resizeOpenCells: async () => ({ inPlace: false }),
    reloadDataset: harness.reloadDataset,
    callbacks: harness.callbacks
  });

  harness.manager.activeDatasetId = metadata.id;
  harness.manager.activeSourceType = 'local-demo';
  harness.manager.activeMetadata = metadata;
  harness.manager.datasetListeners[0]({
    baseUrl: 'anndata://local-demo/in-flight/',
    datasetId: metadata.id,
    loadMethod: 'dataset-dropdown',
    metadata,
    previousDatasetId: null,
    previousSourceType: null,
    sourceType: 'local-demo'
  });
  resolveCatalog(catalog);

  assert.deepEqual(await controls.catalogReady, { status: 'ready' });
  assert.equal(harness.select.value, 'dataset:local-demo:in-flight');
  assert.equal(harness.select.options.length, 2);
  assert.equal(harness.card.state === 'loading', false);
});

test('selection reloads in place and None clears every exact runtime owner', async t => {
  const metadata = makeIdentity('local', 'Local data', 0);
  const harness = makeHarness([
    { sourceType: 'local-demo', datasets: [metadata], error: null }
  ]);
  t.after(harness.browser.restore);
  const controls = initDatasetControls({
    dom: harness.dom,
    datasetCard: harness.card,
    dataSourceManager: harness.manager,
    datasetChanges: harness.datasetChanges,
    clearDataset: harness.clearDataset,
    resizeOpenCells: async () => ({ inPlace: false }),
    reloadDataset: harness.reloadDataset,
    callbacks: harness.callbacks
  });
  assert.deepEqual(await controls.catalogReady, { status: 'ready' });

  await chooseDataset(harness, 'local');
  assert.equal(harness.manager.getCurrentDatasetId(), 'local');
  assert.equal(harness.reloads.length, 1);
  assert.deepEqual(
    {
      datasetId: harness.reloads[0].datasetId,
      loadMethod: harness.reloads[0].loadMethod,
      sourceType: harness.reloads[0].sourceType
    },
    {
      datasetId: 'local',
      loadMethod: 'dataset-dropdown',
      sourceType: 'local-demo'
    }
  );
  assert.equal(harness.select.value, 'dataset:local-demo:local');
  assert.equal(harness.card.cells, '0');
  // The opening progress announces how the change went; the controls add
  // no toast of their own.
  assert.equal(
    harness.statuses.some(status => status.message === 'Dataset loaded'),
    false
  );
  assert.equal(harness.browser.historyCalls.length, 0);

  assert.equal(await controls.clearDataset(), true);
  assert.equal(harness.manager.getCurrentDatasetId(), null);
  assert.equal(harness.manager.getCurrentSourceType(), null);
  assert.equal(harness.manager.getCurrentMetadata(), null);
  assert.equal(harness.select.value, NONE_DATASET_VALUE);
  assert.equal(harness.state.varData, null);
  assert.deepEqual(
    harness.stateCalls.map(call => Array.isArray(call) ? call[0] : call),
    [
      'setFieldLoader',
      'setVarFieldLoader',
      'initScene',
      'clearActiveField',
      'clearActivePageHighlights',
      'clearSnapshotViews'
    ]
  );
  assert.deepEqual(
    harness.viewerCalls.map(call => Array.isArray(call) ? call[0] : call),
    ['clearSnapshotViews', 'updateHighlight']
  );
  assert.equal(harness.browser.historyCalls.length, 0);
  assert.deepEqual(harness.clearCalls, ['clear']);
  assert.deepEqual(harness.statuses, [], 'the empty viewer says it');
});

test('a sample\'s new version opens from the samples listed anew, over the one shown', async t => {
  const metadata = makeIdentity('local', 'Local data', 0);
  const harness = makeHarness([{ sourceType: 'local-demo', datasets: [metadata], error: null }]);
  t.after(harness.browser.restore);
  const anew = { getType: () => 'local-demo' };
  harness.manager.getSource = sourceType => ({ getType: () => sourceType, again: () => anew });
  const controls = initDatasetControls({
    dom: harness.dom, datasetCard: harness.card, dataSourceManager: harness.manager, datasetChanges: harness.datasetChanges,
    clearDataset: harness.clearDataset, resizeOpenCells: async () => ({ inPlace: false }), reloadDataset: harness.reloadDataset, callbacks: harness.callbacks
  });
  await controls.catalogReady;
  await chooseDataset(harness, 'local');
  // Chosen again it is the one shown; its new version is read though its id is the same.
  await chooseDataset(harness, 'local');
  assert.equal(harness.reloads.length, 1);
  assert.equal(await controls.openNewVersion(), true);
  assert.deepEqual(harness.reloads.slice(1).map(({ datasetId, source }) => [datasetId, source === anew]), [['local', true]]);
  assert.equal(harness.select.value, 'dataset:local-demo:local');
});

test('a superseded None selection remains owned by the newer dataset intent', async t => {
  const metadata = makeIdentity('current', 'Current');
  const harness = makeHarness([
    { sourceType: 'local-demo', datasets: [metadata], error: null }
  ]);
  t.after(harness.browser.restore);
    const superseded = cancelled('superseded',
    'A newer selection owns dataset publication.'
  );
  const controls = initDatasetControls({
    dom: harness.dom,
    datasetCard: harness.card,
    dataSourceManager: harness.manager,
    datasetChanges: harness.datasetChanges,
    clearDataset: async () => {
      throw superseded;
    },
    resizeOpenCells: async () => ({ inPlace: false }),
    reloadDataset: harness.reloadDataset,
    callbacks: harness.callbacks
  });
  assert.deepEqual(await controls.catalogReady, { status: 'ready' });

  await assert.rejects(
    controls.clearDataset(),
    error => error === superseded && isCancellation(error)
  );
  assert.equal(
    harness.statuses.some(({ message, isError }) =>
      isError === true && message === 'The dataset could not be closed.'
    ),
    false
  );
});

test('an older DOM selection settlement cannot mutate a newer pending selection', async t => {
  const current = makeIdentity('current', 'Current');
  const first = makeIdentity('first', 'First');
  const second = makeIdentity('second', 'Second');
  const harness = makeHarness([
    {
      sourceType: 'local-demo',
      datasets: [current, first, second],
      error: null
    }
  ]);
  t.after(harness.browser.restore);
  harness.manager.activeDatasetId = current.id;
  harness.manager.activeSourceType = 'local-demo';
  harness.manager.activeMetadata = current;
  const pending = new Map();
  const reloadDataset = selection => {
    const request = createDeferred();
    pending.set(selection.datasetId, { request, selection });
    return request.promise;
  };
  const controls = initDatasetControls({
    dom: harness.dom,
    datasetCard: harness.card,
    dataSourceManager: harness.manager,
    datasetChanges: harness.datasetChanges,
    clearDataset: harness.clearDataset,
    reloadDataset,
    resizeOpenCells: async () => ({ inPlace: false }),
    callbacks: harness.callbacks
  });
  assert.deepEqual(await controls.catalogReady, { status: 'ready' });

  dispatchDatasetSelection(
    harness,
    'dataset:local-demo:first'
  );
  assert.equal(pending.has('first'), true);
  dispatchDatasetSelection(
    harness,
    'dataset:local-demo:second'
  );
  assert.equal(pending.has('second'), true);
  const newerPendingUi = captureDatasetUi(harness);
  assert.equal(newerPendingUi.value, 'dataset:local-demo:second');
  assert.equal(newerPendingUi.state, 'loading');

  pending.get('first').request.reject(
    cancelled('superseded',
      'The second DOM selection owns publication.'
    )
  );
  await settleDatasetEvent();
  assert.deepEqual(captureDatasetUi(harness), newerPendingUi);

  const secondSelection = pending.get('second').selection;
  await harness.manager.switchToDataset(
    secondSelection.sourceType,
    secondSelection.datasetId,
    { loadMethod: secondSelection.loadMethod }
  );
  pending.get('second').request.resolve(true);
  await settleDatasetEvent();
  assert.equal(
    harness.select.value,
    'dataset:local-demo:second'
  );
  assert.equal(harness.card.state === 'loading', false);
  // The opening progress announces how the change went; the controls add
  // no toast of their own.
  assert.equal(
    harness.statuses.some(status => status.message === 'Dataset loaded'),
    false
  );
});

test('selecting the committed dataset retires an older pending DOM intent', async t => {
  const current = makeIdentity('current', 'Current', 12);
  const pendingMetadata = makeIdentity('pending', 'Pending', 24);
  const harness = makeHarness([
    {
      sourceType: 'local-demo',
      datasets: [current, pendingMetadata],
      error: null
    }
  ]);
  t.after(harness.browser.restore);
  harness.manager.activeDatasetId = current.id;
  harness.manager.activeSourceType = 'local-demo';
  harness.manager.activeMetadata = current;
  const pending = createDeferred();
  const controls = initDatasetControls({
    dom: harness.dom,
    datasetCard: harness.card,
    dataSourceManager: harness.manager,
    datasetChanges: harness.datasetChanges,
    clearDataset: harness.clearDataset,
    resizeOpenCells: async () => ({ inPlace: false }),
    reloadDataset: () => pending.promise,
    callbacks: harness.callbacks
  });
  assert.deepEqual(await controls.catalogReady, { status: 'ready' });

  dispatchDatasetSelection(
    harness,
    'dataset:local-demo:pending'
  );
  assert.equal(harness.card.state, 'loading');
  assert.equal(harness.card.cells, '');

  dispatchDatasetSelection(
    harness,
    'dataset:local-demo:current'
  );
  await settleDatasetEvent();
  const currentUi = captureDatasetUi(harness);
  assert.equal(currentUi.value, 'dataset:local-demo:current');
  assert.equal(currentUi.state, 'ready');
  assert.equal(currentUi.cells, '12');
  assert.equal(
    currentUi.statuses.some(status => status.message === 'Dataset loaded'),
    false
  );

  pending.reject(
    cancelled('superseded',
      'The committed dataset selection retired pending work.'
    )
  );
  await settleDatasetEvent();
  assert.deepEqual(captureDatasetUi(harness), currentUi);
});

test('DOM switch failure rolls back selection and preserves terminal error styling', async t => {
  const metadata = makeIdentity('broken', 'Broken');
  const harness = makeHarness([
    { sourceType: 'local-demo', datasets: [metadata], error: null }
  ]);
  t.after(harness.browser.restore);
  const controls = initDatasetControls({
    dom: harness.dom,
    datasetCard: harness.card,
    dataSourceManager: harness.manager,
    datasetChanges: harness.datasetChanges,
    clearDataset: harness.clearDataset,
    resizeOpenCells: async () => ({ inPlace: false }),
    reloadDataset: harness.reloadDataset,
    callbacks: harness.callbacks
  });
  assert.deepEqual(await controls.catalogReady, { status: 'ready' });

  harness.manager.switchError = new Error('switch rejected');
  dispatchDatasetSelection(
    harness,
    'dataset:local-demo:broken'
  );
  await settleDatasetEvent();

  assert.equal(harness.select.value, NONE_DATASET_VALUE);
  assert.equal(harness.card.state === 'loading', false);
  // One notification, one sentence; the raw text is its Details. What to do
  // stays next to the selector, with the retry.
  assert.deepEqual(harness.statuses.at(-1), {
    message: 'Could not open "Broken".',
    isError: true,
    details: 'switch rejected'
  });

  // It is about this opening: the next dataset that opens withdraws it.
  assert.ok(getOpeningProgress().takeEarlierNotices().includes(`status-${harness.statuses.length}`));

  // A failure written for the person says its reason itself.
  harness.manager.switchError = explainedFailure('The cell column "a " cannot be displayed exactly.', 'field-name-undisplayable');
  dispatchDatasetSelection(harness, 'dataset:local-demo:broken');
  await settleDatasetEvent();
  assert.equal(harness.statuses.at(-1).message, '"Broken" could not be opened: The cell column "a " cannot be displayed exactly.');
});

test('DOM None and malformed failures preserve rollback error styling', async t => {
  const metadata = makeIdentity('current', 'Current');
  const harness = makeHarness([
    { sourceType: 'local-demo', datasets: [metadata], error: null }
  ]);
  t.after(harness.browser.restore);
  harness.manager.activeDatasetId = metadata.id;
  harness.manager.activeSourceType = 'local-demo';
  harness.manager.activeMetadata = metadata;
  const controls = initDatasetControls({
    dom: harness.dom,
    datasetCard: harness.card,
    dataSourceManager: harness.manager,
    datasetChanges: harness.datasetChanges,
    clearDataset: async () => {
      throw new Error('clear rejected');
    },
    resizeOpenCells: async () => ({ inPlace: false }),
    reloadDataset: harness.reloadDataset,
    callbacks: harness.callbacks
  });
  assert.deepEqual(await controls.catalogReady, { status: 'ready' });

  dispatchDatasetSelection(harness, NONE_DATASET_VALUE);
  await settleDatasetEvent();
  assert.equal(
    harness.select.value,
    'dataset:local-demo:current'
  );
  assert.equal(harness.card.state === 'loading', false);
  assert.deepEqual(harness.statuses.at(-1), {
    message: 'The dataset could not be closed.',
    isError: true,
    details: 'clear rejected'
  });

  const listener = harness.select.listeners.get('change');
  assert.equal(typeof listener, 'function');
  listener({ currentTarget: null });
  await settleDatasetEvent();
  assert.equal(
    harness.select.value,
    'dataset:local-demo:current'
  );
  assert.equal(harness.card.state === 'loading', false);
  assert.deepEqual(harness.statuses.at(-1), {
    message: 'That dataset choice could not be applied.',
    isError: true,
    details: 'Dataset change DOM event must be owned by the dataset select.'
  });
});

test('terminal switch and malformed event failures are not guessed or hidden', async t => {
  const metadata = makeIdentity('broken', 'Broken');
  const harness = makeHarness([
    { sourceType: 'local-demo', datasets: [metadata], error: null }
  ]);
  t.after(harness.browser.restore);
  const controls = initDatasetControls({
    dom: harness.dom,
    datasetCard: harness.card,
    dataSourceManager: harness.manager,
    datasetChanges: harness.datasetChanges,
    clearDataset: harness.clearDataset,
    resizeOpenCells: async () => ({ inPlace: false }),
    reloadDataset: harness.reloadDataset,
    callbacks: harness.callbacks
  });
  assert.deepEqual(await controls.catalogReady, { status: 'ready' });

  harness.manager.switchError = new Error('switch rejected');
  await chooseDataset(harness, 'broken');
  assert.notEqual(harness.manager.getCurrentDatasetId(), 'broken');
  assert.equal(harness.reloads.length, 1);
  assert.equal(harness.card.state === 'loading', false);
  // One notification, one sentence; the raw text is its Details. What to do
  // stays next to the selector, with the retry.
  assert.deepEqual(harness.statuses.at(-1), {
    message: 'Could not open "Broken".',
    isError: true,
    details: 'switch rejected'
  });

  assert.throws(
    () => harness.manager.datasetListeners[0]({
      baseUrl: null,
      datasetId: null,
      loadMethod: null,
      metadata: null,
      previousDatasetId: null,
      previousSourceType: null,
      sourceType: null,
      legacyDataset: null
    }),
    { code: 'record-keys' }
  );
});

// ---------------------------------------------------------------------------
// Per-source catalog failure and recovery
// ---------------------------------------------------------------------------
// getAllDatasets() reports one record per probed source. A source that failed
// carries an Error and no datasets; a source that is merely unavailable is not
// reported at all. The selector must keep listing the sources that answered,
// say plainly which one did not, and offer the retry that clears the cached
// failure -- without that retry the only recovery is a page reload.

test('a failed source is named next to the selector while healthy sources still list', async t => {
  const metadata = makeIdentity('local', 'Local dataset', 20);
  const harness = makeHarness([
    {
      sourceType: 'local-demo',
      datasets: [],
      error: new Error(
        'Sample catalog https://catalog.cellucid.test/datasets.json: ' +
        'CORS owner rejected the request'
      )
    },
    {
      sourceType: 'link',
      datasets: [metadata, makeIdentity('linked', 'Linked dataset', 4)],
      error: null
    }
  ]);
  t.after(harness.browser.restore);
  const controls = initDatasetControls({
    dom: harness.dom,
    datasetCard: harness.card,
    dataSourceManager: harness.manager,
    datasetChanges: harness.datasetChanges,
    clearDataset: harness.clearDataset,
    resizeOpenCells: async () => ({ inPlace: false }),
    reloadDataset: harness.reloadDataset,
    callbacks: harness.callbacks
  });

  assert.deepEqual(await controls.catalogReady, { status: 'ready' });
  assert.equal(harness.select.disabled, false);
  assert.deepEqual(
    harness.select.options.map(option => option.value),
    ['__none__', 'dataset:link:local', 'dataset:link:linked'],
    'one unreachable catalog must not remove the sources that answered'
  );

  const { notice, messageEl, retryButton } = harness.catalogNotice();
  assert.equal(notice.hidden, false);
  assert.equal(notice.getAttribute('role'), 'status');
  assert.equal(notice.classList.contains('dataset-notice'), true);
  assert.match(messageEl.textContent, /Sample datasets could not be loaded/);
  assert.doesNotMatch(
    messageEl.textContent,
    /CORS|https:|Error/,
    'the notice must not quote the transport diagnostic at a biologist'
  );
  assert.match(messageEl.textContent, /try again/i);
  assert.equal(retryButton.tagName, 'BUTTON');
  assert.equal(retryButton.textContent, 'Try again');
  assert.equal(retryButton.disabled, false);
  assert.equal(harness.card.state === 'loading', false);
  assert.deepEqual(harness.manager.catalogCalls, [{ refresh: false }]);
});

/** One dataset of a catalog the listing could not read, as its source says it (`unlistedDatasets`). */
function unlistedDataset(name, code) {
  return { id: name, name, error: new DataSourceError(`Dataset '${name}' cannot be listed`, code, 'local-demo', { unlisted: name }) };
}

test('the samples that can be read are offered, the open one stays chosen, and each that cannot is named until it is read', async t => {
  const open = makeIdentity('open', 'Open atlas', 20);
  const other = makeIdentity('other', 'Other atlas', 30);
  const partly = [{
    sourceType: 'local-demo',
    datasets: [open, other],
    unlisted: [
      unlistedDataset('gone-a', 'host-no-such-file'),
      unlistedDataset('gone-b', 'host-no-such-file'),
      unlistedDataset('foreign', 'catalog-id-mismatch'),
    ],
    error: null,
  }];
  const harness = makeHarness(partly);
  t.after(harness.browser.restore);
  harness.manager.activeDatasetId = 'open';
  harness.manager.activeSourceType = 'local-demo';
  harness.manager.activeMetadata = open;
  let failing = false;
  const controls = initDatasetControls({
    dom: harness.dom,
    datasetCard: harness.card,
    dataSourceManager: harness.manager,
    datasetChanges: harness.datasetChanges,
    clearDataset: harness.clearDataset,
    resizeOpenCells: async () => ({ inPlace: false }),
    reloadDataset: async selection => {
      if (failing) throw new Error('damaged');
      await harness.manager.switchToDataset(selection.sourceType, selection.datasetId, { loadMethod: selection.loadMethod });
      return true;
    },
    callbacks: harness.callbacks
  });
  assert.deepEqual(await controls.catalogReady, { status: 'ready' });
  assert.deepEqual(harness.select.options.map(option => option.value), ['__none__', 'dataset:local-demo:open', 'dataset:local-demo:other']);
  assert.equal(harness.select.value, 'dataset:local-demo:open');
  const { notice, messageEl, retryButton } = harness.catalogNotice();
  const said = messageEl.textContent;
  assert.equal(notice.hidden, false);
  for (const { name } of partly[0].unlisted) assert.equal(said.split(`“${name}”`).length, 2, `${name} is named once: ${said}`);
  // Those of one reason share its sentence; another reason is another's.
  assert.ok(said.indexOf('“gone-b”') - said.indexOf('“gone-a”') < 20, said);

  // A choice that fails says so in its place; once a dataset, or none, is shown, what is missing from the list is said again.
  failing = true;
  await chooseDataset(harness, 'other');
  assert.notEqual(messageEl.textContent, said);
  assert.equal(notice.hidden, false);
  await controls.populateDatasetDropdown();
  assert.notEqual(messageEl.textContent, said, 'a listing that ends meanwhile leaves the failure on screen');
  failing = false;
  await chooseDataset(harness, 'other');
  assert.equal(messageEl.textContent, said);
  dispatchDatasetSelection(harness, NONE_DATASET_VALUE);
  await settleDatasetEvent();
  assert.deepEqual([notice.hidden, messageEl.textContent], [false, said]);

  harness.manager.catalog = [{ sourceType: 'local-demo', datasets: [open, other], error: null }];
  retryButton.listeners.get('click')();
  await settleDatasetEvent();
  assert.deepEqual(harness.manager.catalogCalls.at(-1), { refresh: true });
  assert.equal(notice.hidden, true);
});

test('an unavailable source is never announced as a failure', async t => {
  const metadata = makeIdentity('local', 'Local dataset', 20);
  // An unavailable source produces no record at all, so the only entry here is
  // the healthy one and nothing must be said about anything else.
  const harness = makeHarness([
    { sourceType: 'local-demo', datasets: [metadata], error: null }
  ]);
  t.after(harness.browser.restore);
  const controls = initDatasetControls({
    dom: harness.dom,
    datasetCard: harness.card,
    dataSourceManager: harness.manager,
    datasetChanges: harness.datasetChanges,
    clearDataset: harness.clearDataset,
    resizeOpenCells: async () => ({ inPlace: false }),
    reloadDataset: harness.reloadDataset,
    callbacks: harness.callbacks
  });

  assert.deepEqual(await controls.catalogReady, { status: 'ready' });
  const { notice, messageEl } = harness.catalogNotice();
  assert.equal(notice.hidden, true);
  assert.equal(messageEl.textContent, '');
});

test('the notice retry clears the cached failure and reports its outcome', async t => {
  const metadata = makeIdentity('sample', 'Sample dataset', 44);
  const failedCatalog = [
    {
      sourceType: 'local-demo',
      datasets: [],
      error: new Error('catalog host unreachable')
    }
  ];
  const healedCatalog = [
    { sourceType: 'local-demo', datasets: [metadata], error: null }
  ];
  const harness = makeHarness(failedCatalog);
  t.after(harness.browser.restore);
  const catalogRequests = [];
  let pendingCatalog = null;
  harness.manager.getAllDatasets = options => {
    catalogRequests.push(options === undefined ? null : options);
    return new Promise(resolve => {
      pendingCatalog = resolve;
    }).then(sourceListings);
  };
  const controls = initDatasetControls({
    dom: harness.dom,
    datasetCard: harness.card,
    dataSourceManager: harness.manager,
    datasetChanges: harness.datasetChanges,
    clearDataset: harness.clearDataset,
    resizeOpenCells: async () => ({ inPlace: false }),
    reloadDataset: harness.reloadDataset,
    callbacks: harness.callbacks
  });
  pendingCatalog(failedCatalog);
  assert.deepEqual(await controls.catalogReady, { status: 'ready' });
  assert.deepEqual(catalogRequests, [{ refresh: false }]);

  const { notice, messageEl, retryButton } = harness.catalogNotice();
  assert.equal(notice.hidden, false);
  assert.match(messageEl.textContent, /Sample datasets could not be loaded/);

  retryButton.listeners.get('click')();
  assert.deepEqual(
    catalogRequests,
    [{ refresh: false }, { refresh: true }],
    'the retry must be the refreshing pass that clears the cached failure'
  );
  assert.equal(
    notice.hidden,
    false,
    'the affordance must stay put while its own retry is in flight'
  );
  assert.equal(retryButton.disabled, true);
  assert.equal(retryButton.textContent, 'Retrying…');
  assert.equal(harness.select.disabled, true);

  pendingCatalog(healedCatalog);
  await settleDatasetEvent();

  assert.equal(notice.hidden, true);
  assert.equal(retryButton.disabled, false);
  assert.equal(retryButton.textContent, 'Try again');
  assert.equal(harness.select.disabled, false);
  assert.deepEqual(
    harness.select.options.map(option => option.value),
    ['__none__', 'dataset:local-demo:sample']
  );
  assert.deepEqual(harness.statuses.at(-1), {
    message: 'Dataset list reloaded',
    isError: false
  });
});

test('a retry that fails again says so instead of settling silently', async t => {
  const failedCatalog = [
    {
      sourceType: 'local-demo',
      datasets: [],
      error: new Error('catalog host unreachable')
    },
    {
      sourceType: 'link',
      datasets: [],
      error: new Error('rate limited')
    }
  ];
  const harness = makeHarness(failedCatalog);
  t.after(harness.browser.restore);
  const controls = initDatasetControls({
    dom: harness.dom,
    datasetCard: harness.card,
    dataSourceManager: harness.manager,
    datasetChanges: harness.datasetChanges,
    clearDataset: harness.clearDataset,
    resizeOpenCells: async () => ({ inPlace: false }),
    reloadDataset: harness.reloadDataset,
    callbacks: harness.callbacks
  });
  assert.deepEqual(await controls.catalogReady, { status: 'ready' });

  const { messageEl, retryButton } = harness.catalogNotice();
  assert.match(
    messageEl.textContent,
    /Sample datasets and Linked data could not be loaded/,
    'every failed source must be named, in the words the dropdown uses'
  );
  assert.equal(harness.select.value, '__none__');
  assert.deepEqual(
    harness.select.options.map(option => option.value),
    ['__none__', '__catalog_empty__']
  );

  retryButton.listeners.get('click')();
  await settleDatasetEvent();
  assert.deepEqual(
    harness.manager.catalogCalls,
    [{ refresh: false }, { refresh: true }]
  );
  assert.equal(retryButton.disabled, false);
  assert.equal(retryButton.textContent, 'Try again');
  assert.deepEqual(harness.statuses.at(-1), {
    message: messageEl.textContent,
    isError: true
  });
});

test('a total catalog failure offers the retry instead of a page reload', async t => {
  const harness = makeHarness(new Error('catalog offline'));
  t.after(harness.browser.restore);
  const controls = initDatasetControls({
    dom: harness.dom,
    datasetCard: harness.card,
    dataSourceManager: harness.manager,
    datasetChanges: harness.datasetChanges,
    clearDataset: harness.clearDataset,
    resizeOpenCells: async () => ({ inPlace: false }),
    reloadDataset: harness.reloadDataset,
    callbacks: harness.callbacks
  });

  const catalogOutcome = await controls.catalogReady;
  assert.equal(catalogOutcome.status, 'failed');
  const { notice, messageEl, retryButton } = harness.catalogNotice();
  assert.equal(notice.hidden, false);
  assert.match(messageEl.textContent, /dataset list could not be loaded/i);
  assert.doesNotMatch(messageEl.textContent, /catalog offline/);
  assert.equal(retryButton.disabled, false);

  const metadata = makeIdentity('sample', 'Sample dataset', 9);
  harness.manager.catalog = [
    { sourceType: 'local-demo', datasets: [metadata], error: null }
  ];
  retryButton.listeners.get('click')();
  await settleDatasetEvent();

  assert.deepEqual(
    harness.manager.catalogCalls,
    [{ refresh: false }, { refresh: true }]
  );
  assert.equal(notice.hidden, true);
  assert.equal(harness.select.disabled, false);
  assert.deepEqual(
    harness.select.options.map(option => option.value),
    ['__none__', 'dataset:local-demo:sample']
  );
});

test('destroy retires the notice so no dead retry stays on screen', async t => {
  const harness = makeHarness([
    {
      sourceType: 'local-demo',
      datasets: [],
      error: new Error('catalog host unreachable')
    }
  ]);
  t.after(harness.browser.restore);
  const controls = initDatasetControls({
    dom: harness.dom,
    datasetCard: harness.card,
    dataSourceManager: harness.manager,
    datasetChanges: harness.datasetChanges,
    clearDataset: harness.clearDataset,
    resizeOpenCells: async () => ({ inPlace: false }),
    reloadDataset: harness.reloadDataset,
    callbacks: harness.callbacks
  });
  await controls.catalogReady;
  const { notice, retryButton } = harness.catalogNotice();
  assert.equal(notice.hidden, false);

  await controls.destroy();
  assert.equal(notice.hidden, true);
  assert.equal(retryButton.listeners.has('click'), false);
  retryButton.listeners.set('click', () => {});
  assert.deepEqual(harness.manager.catalogCalls, [{ refresh: false }]);
});

test('the catalog contract rejects a source record that reports both datasets and a failure', async t => {
  const metadata = makeIdentity('sample', 'Sample dataset', 3);
  const harness = makeHarness([
    {
      sourceType: 'local-demo',
      datasets: [metadata],
      error: new Error('half-failed')
    }
  ]);
  t.after(harness.browser.restore);
  const controls = initDatasetControls({
    dom: harness.dom,
    datasetCard: harness.card,
    dataSourceManager: harness.manager,
    datasetChanges: harness.datasetChanges,
    clearDataset: harness.clearDataset,
    resizeOpenCells: async () => ({ inPlace: false }),
    reloadDataset: harness.reloadDataset,
    callbacks: harness.callbacks
  });

  const outcome = await controls.catalogReady;
  assert.equal(outcome.status, 'failed');
  assert.equal(outcome.error.code, 'dataset-catalog-source-both');
});

test('a choice overtaken by a change made outside the controls puts the select back', async t => {
  const current = makeIdentity('current', 'Current', 12);
  const target = makeIdentity('target', 'Target', 24);
  const harness = makeHarness([
    {
      sourceType: 'local-demo',
      datasets: [current, target],
      error: null
    }
  ]);
  t.after(harness.browser.restore);
  harness.manager.activeDatasetId = current.id;
  harness.manager.activeSourceType = 'local-demo';
  harness.manager.activeMetadata = current;
  
  const reload = createDeferred();
  const reloadTransactions = [];
  const controls = initDatasetControls({
    dom: harness.dom,
    datasetCard: harness.card,
    dataSourceManager: harness.manager,
    datasetChanges: harness.datasetChanges,
    clearDataset: harness.clearDataset,
    resizeOpenCells: async () => ({ inPlace: false }),
    reloadDataset: selection => {
      reloadTransactions.push(selection.transaction);
      return reload.promise;
    },
    callbacks: harness.callbacks
  });
  assert.deepEqual(await controls.catalogReady, { status: 'ready' });

  const selecting = chooseDataset(harness, 'target');
  // The choice is presented while it loads, under its own transaction.
  assert.equal(harness.select.value, 'dataset:local-demo:target');
  assert.equal(harness.card.state, 'loading');
  assert.equal(reloadTransactions.length, 1);
  assert.equal(reloadTransactions[0].isLatest(), true);
  assert.equal(harness.datasetChanges.settled, false);

  // The benchmark begins its own change in the bootstrap.
  const benchmark = harness.datasetChanges.begin();
  assert.equal(reloadTransactions[0].signal.aborted, true);
  reload.reject(
    cancelled('superseded', 'A newer dataset change began.')
  );
  await selecting;

  assert.equal(harness.select.value, 'dataset:local-demo:current');
  assert.equal(harness.card.state === 'loading', false);
  assert.equal(harness.card.name, 'Current');
  assert.equal(
    harness.statuses.some(({ isError }) => isError === true),
    false,
    'an overtaken choice announces nothing'
  );
  benchmark.finish();
  assert.equal(harness.datasetChanges.settled, true);
});

test('a listed dataset says its cells and its maps, each where its catalog says it; the one opening is marked', async t => {
  const harness = makeHarness([{
    sourceType: 'local-demo', error: null,
    datasets: [
      makeIdentity('suo', 'Suo atlas', 1200),
      { id: 'garcia', name: 'Garcia', description: '', stats: { n_cells: 3400, n_genes: null }, dimensions: [2, 3] },
      { id: 'he', name: 'He', description: '', stats: { n_cells: null, n_genes: null }, dimensions: null },
    ],
  }]);
  t.after(harness.browser.restore);
  const opening = createDeferred();
  const controls = initDatasetControls({
    dom: harness.dom,
    datasetCard: harness.card,
    dataSourceManager: harness.manager,
    datasetChanges: harness.datasetChanges,
    clearDataset: harness.clearDataset,
    resizeOpenCells: async () => ({ inPlace: false }),
    reloadDataset: () => opening.promise,
    callbacks: harness.callbacks
  });
  const startup = controls.loadStartupDataset({
    datasetId: 'suo',
    loadMethod: 'dataset-dropdown',
    sourceType: 'local-demo'
  });
  assert.deepEqual(await controls.catalogReady, { status: 'ready' });
  // The chosen sample says its name alone while the picker is at rest (the
  // Dataset card says the rest); reached for, it says all of it.
  const texts = () => harness.select.options.map(option => option.textContent);
  const others = ['Garcia (3.4K cells · 2D + 3D)', 'He'];
  assert.deepEqual(texts(), ['None', 'Suo atlas · opening…', ...others]);
  assert.equal(harness.select.value, 'dataset:local-demo:suo');
  assert.equal(harness.select.disabled, false);
  harness.select.listeners.get('focus')({ currentTarget: harness.select });
  assert.deepEqual(texts(), ['None', 'Suo atlas (1.2K cells) · opening…', ...others]);
  harness.select.listeners.get('blur')({ currentTarget: harness.select });

  await harness.manager.switchToDataset('local-demo', 'suo', {
    loadMethod: 'dataset-dropdown'
  });
  opening.resolve(true);
  assert.equal(await startup, 'ready');
  assert.deepEqual(texts(), ['None', 'Suo atlas', ...others]);
  assert.equal(harness.select.value, 'dataset:local-demo:suo');
});

test('a listing that settles after a failed switch keeps the switch\'s notice', async t => {
  // A dataset asked for before the listing answered, whose file fails to
  // open, keeps the explanation and its retry when the listing settles.
  const suo = makeIdentity('suo', 'Suo atlas', 1200);
  const garcia = makeIdentity('garcia', 'Garcia', 3400);
  const catalog = [
    { sourceType: 'local-demo', datasets: [suo, garcia], error: null }
  ];
  const harness = makeHarness(catalog);
  t.after(harness.browser.restore);
  const listing = createDeferred();
  harness.manager.getAllDatasets = () => listing.promise.then(sourceListings);
  // Registered as a sample is asked for; nothing of its catalog is read here.
  harness.manager.sampleSource = () => harness.manager.getSource('local-demo');
  const controls = initDatasetControls({
    dom: harness.dom,
    datasetCard: harness.card,
    dataSourceManager: harness.manager,
    datasetChanges: harness.datasetChanges,
    clearDataset: harness.clearDataset,
    resizeOpenCells: async () => ({ inPlace: false }),
    reloadDataset: async selection => {
      if (selection.datasetId === 'kidney') throw datasetGoneFailure('The samples hold', 'sample-no-such-dataset', 'local-demo', 'kidney');
      if (selection.datasetId !== 'suo') throw new Error('garcia.zarr.zip is damaged');
      await harness.manager.switchToDataset('local-demo', 'suo', { loadMethod: 'dataset-dropdown' });
      return true;
    },
    callbacks: harness.callbacks
  });
  assert.equal(await controls.loadStartupDataset({
    datasetId: 'suo',
    loadMethod: 'dataset-dropdown',
    sourceType: 'local-demo'
  }), 'ready');

  // A sample taken out since a session was saved on it: named as the session names it, with why.
  assert.equal(await controls.openDatasetSource({ kind: 'sample', dataset: 'kidney' }, { name: 'Kidney atlas' }), false);
  assert.equal(harness.statuses.at(-1).message,
    '"Kidney atlas" could not be opened: The samples hold no such dataset now; it may have been renamed or taken out.');

  // Not listed yet, so not in the picker: a session or an agent opens it.
  assert.equal(await controls.openDatasetSource({ kind: 'sample', dataset: 'garcia' }), false);
  assert.equal(harness.manager.getCurrentDatasetId(), 'suo');
  const { notice, messageEl } = harness.catalogNotice();
  assert.equal(notice.hidden, false);
  const explanation = messageEl.textContent;
  assert.match(explanation, /could not be opened.* "Suo atlas" is still open\.$/);

  listing.resolve(catalog);
  assert.deepEqual(await controls.catalogReady, { status: 'ready' });
  assert.equal(notice.hidden, false, 'the settled listing must not retire the switch\'s failure');
  assert.equal(messageEl.textContent, explanation);
  assert.equal(harness.select.value, 'dataset:local-demo:suo');
  await controls.destroy();
});

test('a dataset is named by the name the Dataset box shows for it, never by its id, in every label and failure', async t => {
  // Ids as the sources make them: a link's encodes its address, a provider's
  // its record and file; the name is what the source lists it under.
  const cases = [
    { sourceType: 'link', id: `url:${encodeURIComponent('https://host.test/data/atlas.zarr.zip')}`, name: 'atlas' },
    { sourceType: 'link', id: `gh:${encodeURIComponent('theislab/cellucid-datasets@main/suo/suo.zarr')}`, name: 'suo.zarr' },
    { sourceType: 'link', id: `zenodo:1234567:${encodeURIComponent('lung atlas.h5ad')}`, name: 'Lung atlas (Zenodo record 1234567)' },
    { sourceType: 'local-user', id: 'local-user:7f3a9c', name: 'pbmc3k.h5ad' },
    { sourceType: 'remote', id: 'pbmc', name: 'PBMC 3k' },
  ];
  for (const { sourceType, id, name } of cases) {
    const identity = makeIdentity(id, name, 10);
    const harness = makeHarness([{ sourceType, datasets: [identity], error: null }]);
    t.after(harness.browser.restore);
    const labels = [];
    const showLoading = harness.card.showLoading.bind(harness.card);
    harness.card.showLoading = label => {
      labels.push(label);
      showLoading(label);
    };
    const reloads = [];
    let fail = false;
    let inPlace = true;
    harness.manager.getSource = type => ({
      getType: () => type,
      getAnnDataSource: () => ({ reopenCells: async () => ({}) }),
    });
    const controls = initDatasetControls({
      dom: harness.dom,
      datasetCard: harness.card,
      dataSourceManager: harness.manager,
      datasetChanges: harness.datasetChanges,
      clearDataset: harness.clearDataset,
      resizeOpenCells: async () => ({ inPlace }),
      reloadDataset: async selection => {
        reloads.push(selection);
        if (fail) throw new Error('the host answered 503');
        await harness.manager.switchToDataset(selection.sourceType, selection.datasetId, { loadMethod: 'dataset-dropdown' });
        return true;
      },
      callbacks: harness.callbacks
    });
    assert.deepEqual(await controls.catalogReady, { status: 'ready' });

    // Opened (its source listed it, the picker may not offer it).
    assert.equal(await controls.loadStartupDataset({ datasetId: id, loadMethod: 'dataset-dropdown', sourceType }), 'ready');
    assert.equal(labels.at(-1), `Loading ${name}…`, `${sourceType} ${id}`);
    assert.equal(reloads.at(-1).name, name);
    // Read again with other cells.
    assert.deepEqual(await controls.reopenOpenDataset({ mode: 'all' }), { shown: true, inPlace: true });
    assert.equal(labels.at(-1), `Reading ${name} again…`);
    // A failure names it too (read again from the file, which fails).
    fail = true;
    inPlace = false;
    assert.deepEqual(await controls.reopenOpenDataset({ mode: 'all' }), { shown: false, inPlace: false });
    const said = harness.statuses.map(status => status.message).join(' ');
    assert.match(said, new RegExp(`"${name.replace(/[()]/g, '\\$&')}" could not be opened|Could not open "${name.replace(/[()]/g, '\\$&')}"`));
    for (const text of [...labels, said]) {
      assert.equal(text.includes(id), false, `${text} names ${id}`);
    }
    await controls.destroy();
  }
});

test('a dataset no listing named yet is "the dataset", never its id', async t => {
  const id = `url:${encodeURIComponent('https://host.test/data/atlas.zarr.zip')}`;
  const harness = makeHarness([]);
  t.after(harness.browser.restore);
  const reloads = [];
  const unreachable = new Error('unreachable');
  const controls = initDatasetControls({
    dom: harness.dom,
    datasetCard: harness.card,
    dataSourceManager: harness.manager,
    datasetChanges: harness.datasetChanges,
    clearDataset: harness.clearDataset,
    resizeOpenCells: async () => ({ inPlace: false }),
    reloadDataset: async selection => {
      reloads.push({ selection, label: harness.card.name });
      throw unreachable;
    },
    callbacks: harness.callbacks
  });
  assert.deepEqual(await controls.catalogReady, { status: 'ready' });
  await assert.rejects(controls.loadStartupDataset({ datasetId: id, loadMethod: 'dataset-dropdown', sourceType: 'link' }), error => error === unreachable);
  assert.equal(reloads[0].label, 'Loading the dataset…');
  assert.equal(reloads[0].selection.name, null);
  // A startup that listed it names it.
  await controls.loadStartupDataset({ datasetId: id, loadMethod: 'dataset-dropdown', sourceType: 'link', name: 'atlas' }).catch(() => {});
  assert.equal(reloads[1].label, 'Loading atlas…');
  assert.equal(harness.statuses.some(status => status.message.includes(id)), false);
  await controls.destroy();
});

test('a change the person stops while it is the newest puts the Dataset box and the select back, saying nothing more', async t => {
  // Kept by the person (the unkept-work question's Cancel, an agent's opening they denied, the
  // opening's Cancel): the Dataset box does not keep saying "Loading …", the select does not keep
  // the other dataset, and a cancelled pick does not say "A newer dataset selection is now active."
  const shown = makeIdentity('shown', 'Shown data', 0);
  const other = makeIdentity('other', 'Other data', 1);
  const harness = makeHarness([
    { sourceType: 'local-demo', datasets: [shown, other], error: null }
  ]);
  t.after(harness.browser.restore);
  let keep = false;
  const controls = initDatasetControls({
    dom: harness.dom,
    datasetCard: harness.card,
    dataSourceManager: harness.manager,
    datasetChanges: harness.datasetChanges,
    clearDataset: harness.clearDataset,
    resizeOpenCells: async () => ({ inPlace: false }),
    reloadDataset: async selection => {
      if (keep) {
        selection.transaction.cancel();
        throw cancelled('user', 'The person kept the dataset shown.');
      }
      return harness.reloadDataset(selection);
    },
    callbacks: harness.callbacks
  });
  assert.deepEqual(await controls.catalogReady, { status: 'ready' });
  await chooseDataset(harness, 'shown');
  assert.equal(harness.manager.getCurrentDatasetId(), 'shown');
  keep = true;
  const before = harness.statuses.length;
  await chooseDataset(harness, 'other').catch(() => false);
  assert.equal(harness.card.state, 'ready');
  assert.equal(harness.card.name, 'Shown data');
  assert.equal(harness.select.value, 'dataset:local-demo:shown');
  // The select's own pick, stopped the same way, says nothing either.
  harness.select.value = 'dataset:local-demo:other';
  await harness.select.listeners.get('change')({ type: 'change', target: harness.select });
  assert.equal(harness.select.value, 'dataset:local-demo:shown');
  assert.equal(harness.statuses.slice(before).some(status => /newer dataset selection/.test(status.message)), false);
  assert.equal(harness.card.name, 'Shown data');
});

test('while a choice opens, a late write of the dataset it replaces leaves the Dataset box saying what opens; the choice shows its own once published, and the dataset shown again once it fails', async t => {
  // The dataset shown finishes its own opening after a choice began (its interface's last
  // step, `refreshDatasetUI`), or grows its open cells in place (`refreshOpenCells`): the box
  // keeps saying what is opening, so a choice that then fails or stops is seen to end.
  const current = makeIdentity('current', 'Current', 12);
  const target = makeIdentity('target', 'Target', 24);
  const broken = makeIdentity('broken', 'Broken', 36);
  const harness = makeHarness([
    { sourceType: 'local-demo', datasets: [current, target, broken], error: null }
  ]);
  t.after(harness.browser.restore);
  const reloads = new Map([['target', createDeferred()], ['broken', createDeferred()]]);
  const controls = initDatasetControls({
    dom: harness.dom,
    datasetCard: harness.card,
    dataSourceManager: harness.manager,
    datasetChanges: harness.datasetChanges,
    clearDataset: harness.clearDataset,
    resizeOpenCells: async () => ({ inPlace: false }),
    reloadDataset: selection => (selection.datasetId === 'current' ? harness.reloadDataset(selection) : reloads.get(selection.datasetId).promise),
    callbacks: harness.callbacks
  });
  assert.deepEqual(await controls.catalogReady, { status: 'ready' });
  await chooseDataset(harness, 'current');
  assert.equal(harness.manager.getCurrentDatasetId(), 'current');
  assert.equal(harness.card.name, 'Current');

  const opening = chooseDataset(harness, 'target');
  assert.deepEqual([harness.card.state, harness.card.name], ['loading', 'Loading Target…']);
  controls.refreshDatasetUI(current);
  controls.refreshOpenCells(current);
  assert.deepEqual([harness.card.state, harness.card.name, harness.card.cells], ['loading', 'Loading Target…', '']);
  // Its own dataset published: shown at once, before the rest of its opening ends.
  await harness.manager.switchToDataset('local-demo', 'target', { loadMethod: 'dataset-dropdown' });
  assert.deepEqual([harness.card.state, harness.card.name], ['ready', 'Target']);
  controls.refreshDatasetUI(target);
  assert.deepEqual([harness.card.state, harness.card.name], ['ready', 'Target']);
  reloads.get('target').resolve(true);
  await opening;
  assert.deepEqual([harness.card.state, harness.card.name, harness.select.value], ['ready', 'Target', 'dataset:local-demo:target']);

  // A choice that fails after such a late write: the box shows the dataset still open, and the failure is said.
  const failing = chooseDataset(harness, 'broken');
  controls.refreshDatasetUI(target);
  assert.deepEqual([harness.card.state, harness.card.name], ['loading', 'Loading Broken…']);
  const before = harness.statuses.length;
  reloads.get('broken').reject(new Error('The file is not an AnnData file.'));
  await failing;
  assert.deepEqual([harness.card.state, harness.card.name, harness.select.value], ['ready', 'Target', 'dataset:local-demo:target']);
  assert.deepEqual(harness.statuses.slice(before).map(status => [status.message, status.isError]), [['Could not open "Broken".', true]]);
});

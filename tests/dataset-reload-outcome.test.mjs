import './helpers/anndata-reader-in-process.mjs';
import assert from 'node:assert/strict';
import test from 'node:test';

import { getNotificationCenter } from '../assets/js/app/notification-center.js';
import { initDatasetConnections } from '../assets/js/app/ui/modules/dataset-connections.js';
import { createOpenMenuDom } from './helpers/open-menu-dom.mjs';
import { recordOpenings } from './helpers/opening-events.mjs';
import { createTestDatasetIntents } from './helpers/dataset-intents.mjs';
import { DATA_LOAD_METHODS } from '../assets/js/app/data-load-methods.js';
import { loadPointsBinary } from '../assets/js/data/data-loaders.js';
import { getDataSourceManager } from '../assets/js/data/data-source-manager.js';
import { DimensionManager } from '../assets/js/data/dimension-manager.js';
import { debug } from '../assets/js/utils/debug.js';
import { loadsAsReader } from './helpers/dimension-loads.mjs';
import { settle } from './helpers/virtual-time.mjs';
import { cancelled, cancellationKind, isCancellation } from '../assets/js/utils/abort.js';
import { promiseWithResolvers } from '../assets/js/utils/promise-resolvers.js';
import { makeStoresAhead } from '../assets/js/app/dataset/stores-ahead.js';
import { datasetChanges } from './helpers/dataset-changes.mjs';


/**
 * A dataset identity's `embeddings` metadata: one item per `[id,
 * dimension]`, in the (dimension, id) item order, item `i` on `obsm` entry
 * `i`. Each dimension's default is its first item unless `defaults` names
 * another.
 */
function embeddingsMetadata(entries, { defaults = {}, defaultDimension } = {}) {
  const items = {};
  const slots = {};
  entries.forEach(([id, dimension], index) => {
    const columns = Array.from({ length: dimension }, (_, column) => column);
    items[id] = {
      label: id,
      dimension,
      path: `obsm/${index}/${columns.join('-')}`,
      source: { key: id, columns },
    };
    slots[`${dimension}d`] ??= id;
  });
  const dimensions = entries.map(([, dimension]) => dimension);
  return {
    default_dimension: defaultDimension ?? Math.max(...dimensions),
    defaults: { ...slots, ...defaults },
    items,
  };
}

function deferred() {
  let resolve;
  let reject;
  const promise = new Promise((resolvePromise, rejectPromise) => {
    resolve = resolvePromise;
    reject = rejectPromise;
  });
  return { promise, resolve, reject };
}

function createFileInput() {
  const listeners = new Map();
  let pickerClicks = 0;
  return {
    value: '',
    addEventListener(type, listener) {
      listeners.set(type, listener);
    },
    click() {
      pickerClicks++;
    },
    get pickerClicks() {
      return pickerClicks;
    },
    async select(files) {
      this.value = 'selected';
      this.files = files;
      listeners.get('change')?.();
      await settle();
    }
  };
}

function createButton() {
  const listeners = new Map();
  return {
    attributes: {},
    setAttribute(name, value) {
      this.attributes[name] = value;
    },
    addEventListener(type, listener) {
      listeners.set(type, listener);
    },
    activate() {
      return listeners.get('click')?.();
    }
  };
}

function installBrowserStubs(
  t,
  initialHref = 'https://cellucid.test/?dataset=restored-demo'
) {
  const originals = {
    document: globalThis.document,
    history: globalThis.history,
    window: globalThis.window
  };
  const historyReplacements = [];
  globalThis.document = { addEventListener() {} };
  globalThis.window = {
    addEventListener() {},
    location: {
      href: initialHref,
      search: new URL(initialHref).search
    }
  };
  globalThis.history = {
    replaceState(_state, _title, nextHref) {
      const nextUrl = new URL(nextHref, globalThis.window.location.href);
      historyReplacements.push(nextUrl.href);
      globalThis.window.location.href = nextUrl.href;
      globalThis.window.location.search = nextUrl.search;
    }
  };
  globalThis.window.history = globalThis.history;
  t.after(() => {
    for (const [key, value] of Object.entries(originals)) {
      if (value === undefined) delete globalThis[key];
      else globalThis[key] = value;
    }
  });
  return { historyReplacements, initialHref };
}

function captureNotifications(t) {
  const notifications = getNotificationCenter();
  const originals = {
    complete: notifications.complete,
    dismiss: notifications.dismiss,
    fail: notifications.fail,
    loading: notifications.loading,
    success: notifications.success
  };
  const events = [];
  notifications.loading = message => {
    events.push({ kind: 'loading', message });
    return 'local-load';
  };
  notifications.complete = (id, message) => {
    events.push({ id, kind: 'complete', message });
  };
  notifications.dismiss = id => {
    events.push({ id, kind: 'dismiss' });
  };
  notifications.fail = (id, message) => {
    events.push({ id, kind: 'fail', message });
  };
  notifications.success = message => {
    events.push({ kind: 'success', message });
  };
  // A file is shown by the opening progress.
  recordOpenings(t, events);
  t.after(() => Object.assign(notifications, originals));
  return events;
}

function captureDownloadNotifications(t) {
  const notifications = getNotificationCenter();
  const originals = {
    completeDownload: notifications.completeDownload,
    dismissDownload: notifications.dismissDownload,
    failDownload: notifications.failDownload,
    startDownload: notifications.startDownload,
    updateDownload: notifications.updateDownload
  };
  const events = [];
  let nextId = 0;
  notifications.startDownload = (name, totalBytes, options) => {
    const id = `download-${++nextId}`;
    events.push({ id, kind: 'start', name, options, totalBytes });
    return id;
  };
  notifications.updateDownload = (id, loadedBytes, totalBytes) => {
    if (totalBytes !== null && loadedBytes > totalBytes) {
      throw new RangeError(
        `Download loadedBytes ${loadedBytes} exceeds totalBytes ${totalBytes}.`
      );
    }
    events.push({ id, kind: 'update', loadedBytes, totalBytes });
  };
  notifications.completeDownload = id => {
    events.push({ id, kind: 'complete' });
  };
  notifications.dismissDownload = id => {
    events.push({ id, kind: 'dismiss' });
  };
  notifications.failDownload = (id, message) => {
    events.push({ id, kind: 'fail', message });
  };
  t.after(() => Object.assign(notifications, originals));
  return events;
}

function installActiveAnnDataAdapter(t, adapter, sourceType = 'anndata') {
  const manager = getDataSourceManager();
  const previous = {
    activeDatasetId: manager.activeDatasetId,
    activeDatasetMetadata: manager.activeDatasetMetadata,
    activeSource: manager.activeSource,
    lastLoadMethod: manager.lastLoadMethod
  };

  manager.activeSource = {
    datasetId: 'pending-direct-anndata',
    getAdapter: () => adapter,
    getType: () => sourceType
  };
  manager.activeDatasetId = 'pending-direct-anndata';
  manager.activeDatasetMetadata = null;

  t.after(() => {
    Object.assign(manager, previous);
  });
}

async function runLocalSelection(t, { activateDataset, loadFromFile = null, listed = Object.freeze({ status: 'ready' }) }) {
  const browserState = installBrowserStubs(t);
  const notificationEvents = captureNotifications(t);
  const originalDebugError = debug.error;
  debug.error = () => {};
  t.after(() => {
    debug.error = originalDebugError;
  });
  const input = createFileInput();
  const metadata = {
    id: 'local',
    name: 'Local data',
    stats: { n_cells: 2 }
  };
  const candidate = {
    datasetId: 'local',
    disconnectCalls: 0,
    disconnect() {
      this.disconnectCalls++;
    },
    // The file's reader, as `LocalUserDirDataSource.getAnnDataSource()` gives it: every cell open.
    getAnnDataSource: () => ({ getCellSubset: () => ({ nObs: metadata.stats.n_cells, kept: null }) }),
    getType() {
      return 'local-user';
    },
    loadFromFile: loadFromFile ?? (async () => metadata),
  };
  const userSource = {
    candidateCreations: 0,
    createSelectionCandidate() {
      this.candidateCreations++;
      return candidate;
    },
    disconnect() {},
    getType() {
      return 'local-user';
    },
  };
  const sources = new Map([['local-user', userSource]]);
  let populateCalls = 0;

  const datasetIntents = createTestDatasetIntents(async (
    datasetId,
    sourceType,
    loadMethod,
    source
  ) => {
    const ready = await activateDataset({
      datasetId,
      datasetIntents,
      loadMethod,
      source,
      sourceType,
    });
    if (ready === true) sources.set(sourceType, source);
    return ready;
  });
  initDatasetConnections({
    datasetIntents,
    clearDataset: async () => true,
    openSession: async () => {},
    dom: {
      select: { focus() {} },
      ...createOpenMenuDom({ fileInput: input }),
    },
    dataSourceManager: {
      getCurrentSourceType: () => null,
      onDatasetChange: () => {},
      offDatasetChange: () => {},
      getSource: type => sources.get(type) ?? null,
      registerSource(type, source) {
        sources.set(type, source);
      },
      unregisterSource(type) {
        sources.delete(type);
      },
    },
    populateDatasetDropdown: () => {
      populateCalls++;
      return listed;
    },
    noneDatasetValue: '__none__'
  });

  await input.select([{ name: 'example.h5ad' }]);
  return {
    browserState,
    candidate,
    metadata,
    notificationEvents,
    populateCalls,
    userSource,
  };
}

test('required dataset reload reports failure before rejecting the original error', async () => {
  const { reportRequiredDatasetReloadFailure } = await import('../assets/js/app/dataset-reload-outcome.js');
  const reloadError = new Error('required positions failed');
  const events = [];

  await assert.rejects(
    reportRequiredDatasetReloadFailure(
      reloadError,
      error => {
        assert.equal(error, reloadError);
        events.push('failure-ui-and-analytics');
      }
    ),
    error => error === reloadError
  );

  assert.deepEqual(events, ['failure-ui-and-analytics']);
});

test(
  'required dataset reload preserves its primary error when failure reporting also rejects',
  async () => {
    const { reportRequiredDatasetReloadFailure } =
      await import('../assets/js/app/dataset-reload-outcome.js');
    const reloadError = new Error('exact required reload failure');
    const reportingError = new Error('exact failure reporter rejection');

    await assert.rejects(
      reportRequiredDatasetReloadFailure(
        reloadError,
        async () => {
          throw reportingError;
        }
      ),
      error => error === reloadError
    );
    assert.equal(reloadError.cause, reportingError);
  }
);

test('dataset positions must exactly match the canonical cell axis before publication', async () => {
  const { validateDatasetPositionPayload } =
    await import('../assets/js/app/dataset-reload-outcome.js');
  const identity = { stats: { n_cells: 3 } };

  assert.throws(
    () => validateDatasetPositionPayload({
      positions: new Float32Array(8),
      identity,
      dimension: 2
    }),
    { code: 'dataset-positions-length' }
  );
  // A non-finite coordinate never reaches this check: the decode boundary
  // refuses it (tests/position-finiteness-contract.test.mjs), so it is not
  // scanned a second and third time here.
  assert.throws(
    () => validateDatasetPositionPayload({
      positions: new Float64Array(6),
      identity,
      dimension: 2
    }),
    { code: 'dataset-positions-type' }
  );

  const exact = new Float32Array([0, 1, 2, 3, 4, 5]);
  assert.equal(
    validateDatasetPositionPayload({
      positions: exact,
      identity,
      dimension: 2
    }),
    exact
  );
});

test('position staging rejects a misaligned raw payload before normalization or scene work', async () => {
  const { stageDatasetPositionPayload } =
    await import('../assets/js/app/dataset-reload-outcome.js');
  const controller = new AbortController();
  let renderLoads = 0;
  const manager = {
    nCells: 4,
    getDefaultLayoutKey: () => '2d',
    getLayout: layoutKey => ({ layoutKey, dimension: 2 }),
    loadLayout: async () => new Float32Array(8),
    clearCache() {},
    async getPositions() {
      renderLoads++;
      return new Float32Array(12);
    }
  };

  await assert.rejects(
    stageDatasetPositionPayload({
      generation: { identity: { stats: { n_cells: 3 } } },
      dimensionManager: manager,
      signal: controller.signal
    }),
    { code: 'dataset-positions-length' }
  );
  assert.equal(
    renderLoads,
    0,
    'normalization must not run for a misaligned raw cell axis'
  );
});

test('position staging validates raw and rendered buffers and is owner-abortable', async () => {
  const { stageDatasetPositionPayload } =
    await import('../assets/js/app/dataset-reload-outcome.js');
  const controller = new AbortController();
  const calls = [];
  const manager = {
    nCells: 3,
    // The dataset opens on its 2D default, named by its embedding id.
    getDefaultLayoutKey: () => 'X_umap',
    getLayout: layoutKey => ({ layoutKey, dimension: 2 }),
    clearCache() {},
    async loadLayout(layoutKey, options) {
      calls.push(['raw', layoutKey, options]);
      return new Float32Array([0, 0, 1, 1, 2, 2]);
    },
    async getPositions(layoutKey, options) {
      calls.push(['render', layoutKey, options]);
      // Rendered positions keep the embedding's two components per cell.
      return new Float32Array([
        -1, -1,
        0, 0,
        1, 1
      ]);
    }
  };
  const staged = await stageDatasetPositionPayload({
    generation: { identity: { stats: { n_cells: 3 } } },
    dimensionManager: manager,
    signal: controller.signal
  });
  assert.deepEqual(staged, {
    defaultDimension: 2,
    positions: staged.positions
  });
  assert.deepEqual(calls, [
    ['raw', 'X_umap', undefined],
    ['render', 'X_umap', undefined]
  ]);
  assert.equal(staged.positions.length, 6);

  await assert.rejects(
    stageDatasetPositionPayload({
      generation: { identity: { stats: { n_cells: 3 } } },
      dimensionManager: {
        ...manager,
        getPositions: async () => new Float32Array(9)
      },
      signal: new AbortController().signal
    }),
    { code: 'dataset-positions-length' }
  );

  const pendingRaw = deferred();
  let clearCalls = 0;
  const abortingManager = {
    nCells: 0,
    getDefaultLayoutKey: () => 'X_umap',
    getLayout: layoutKey => ({ layoutKey, dimension: 2 }),
    loadLayout: () => pendingRaw.promise,
    getPositions: async () => {
      assert.fail('render positions must not run after owner cancellation');
    },
    clearCache() {
      clearCalls++;
      const error = new Error('synthetic position abort');
      error.name = 'AbortError';
      pendingRaw.reject(error);
    }
  };
  const abortController = new AbortController();
  const pendingStage = stageDatasetPositionPayload({
    generation: { identity: { stats: { n_cells: 3 } } },
    dimensionManager: abortingManager,
    signal: abortController.signal
  });
  abortController.abort();
  await assert.rejects(
    pendingStage,
    error => error?.name === 'AbortError'
  );
  assert.equal(clearCalls, 1);

  await assert.rejects(
    stageDatasetPositionPayload({
      generation: { identity: { stats: { n_cells: 3 } } },
      dimensionManager: manager,
      signal: null
    }),
    { code: 'abort-signal' }
  );

  await assert.rejects(
    stageDatasetPositionPayload({
      generation: { identity: { stats: { n_cells: 3 } } },
      dimensionManager: {
        nCells: 3,
        getDefaultLayoutKey: () => '2d',
        getLayout: layoutKey => ({ layoutKey, dimension: 2 }),
        loadLayout: async () => new Float32Array(6),
        getPositions: async () => new Float32Array(9)
      },
      signal: new AbortController().signal
    }),
    { code: 'dataset-position-manager' }
  );
});

test('dataset reload transactions reject stale commits across local selection epochs', async () => {
  const { createLatestDatasetReloadCoordinator } =
    await import('../assets/js/app/dataset-reload-outcome.js');
  const source = {};
  let identity = {
    baseUrl: 'anndata://first/',
    datasetId: 'first',
    selectionIdentity: 1,
    source
  };
  const coordinator = createLatestDatasetReloadCoordinator(
    () => identity
  );
  const oldGate = deferred();
  const committed = [];

  const older = coordinator.begin();
  const olderWork = (async () => {
    await oldGate.promise;
    older.assertCurrent();
    committed.push('older');
  })();

  identity = {
    baseUrl: 'anndata://second/',
    datasetId: 'second',
    selectionIdentity: 2,
    source
  };
  const newer = coordinator.begin();
  assert.equal(
    older.signal.aborted,
    true,
    'a newer reload must abort the previous staging owner'
  );
  assert.equal(newer.signal.aborted, false);
  newer.assertCurrent();
  committed.push('newer');
  oldGate.resolve();

  await assert.rejects(
    olderWork,
    { name: 'AbortError', kind: 'superseded' }
  );
  assert.equal(older.isCurrent(), false);
  assert.equal(newer.isCurrent(), true);
  assert.deepEqual(committed, ['newer']);

  const repeated = coordinator.begin();
  assert.deepEqual(
    newer.isCurrent(),
    false,
    'a newer reload must supersede an older reload even for one identity'
  );
  repeated.assertCurrent();
});

test('a dataset change supersedes the one in flight the moment it begins', async () => {
  const { createLatestDatasetReloadCoordinator } =
    await import('../assets/js/app/dataset-reload-outcome.js');
  const changes = createLatestDatasetReloadCoordinator(() => ({
    baseUrl: null,
    datasetId: null,
    selectionIdentity: null,
    source: null
  }));
  assert.equal(changes.actionSequence, 0);
  assert.equal(changes.settled, true);
  await changes.whenSettled();

  // The startup load is in flight; a file is chosen before it lands.
  const startupLoad = changes.begin();
  assert.equal(changes.settled, false);
  const file = changes.begin();
  assert.equal(startupLoad.signal.aborted, true);
  assert.equal(startupLoad.isLatest(), false);
  assert.equal(file.isLatest(), true);
  assert.equal(file.generation, startupLoad.generation + 1);

  // A superseded change no longer holds anything back; the newest one does
  // until it finishes, and finishing twice is harmless.
  let settled = false;
  const waiting = changes.whenSettled().then(() => {
    settled = true;
  });
  startupLoad.finish();
  await Promise.resolve();
  assert.equal(settled, false);
  file.finish();
  file.finish();
  await waiting;
  assert.equal(settled, true);
  assert.equal(changes.settled, true);

  // A waiter follows the newest change, even one begun while it waits.
  const sample = changes.begin();
  let followed = false;
  const following = changes.whenSettled().then(() => {
    followed = true;
  });
  const none = changes.begin();
  sample.finish();
  await Promise.resolve();
  await Promise.resolve();
  assert.equal(followed, false);
  none.finish();
  await following;
  assert.equal(followed, true);
});

test('each thing the person does that decides the dataset is heard once; the startup opening is none of them', async () => {
  const { createLatestDatasetReloadCoordinator } =
    await import('../assets/js/app/dataset-reload-outcome.js');
  const changes = createLatestDatasetReloadCoordinator(() => ({
    baseUrl: null,
    datasetId: null,
    selectionIdentity: null,
    source: null
  }));
  // What a connection still waiting for its server hears of (`dataset-connections.js`).
  let heard = 0;
  const stopHearing = changes.onAction(() => { heard += 1; });

  // The page's own dataset begins opening: a link typed before it goes on.
  const startup = changes.beginStartup();
  assert.equal(heard, 0);
  assert.equal(startup.isLatest(), true);

  // A choice replaces what loads, and is heard once it is the newest.
  const choice = changes.begin();
  assert.equal(heard, 1);
  assert.equal(startup.signal.aborted, true, 'the startup opening is superseded');
  assert.throws(() => startup.assertCurrent(), isCancellation);
  choice.finish();

  // A session applied begins no transaction and ends nothing that loads.
  const before = changes.actionSequence;
  assert.equal(changes.recordAction(), before + 1);
  assert.equal(heard, 2);
  assert.equal(choice.isLatest(), true);
  assert.equal(changes.settled, true);

  stopHearing();
  changes.begin().finish();
  assert.equal(heard, 2);
});

test('retiring the changes stops the one in flight and admits no other', async () => {
  const { createLatestDatasetReloadCoordinator } =
    await import('../assets/js/app/dataset-reload-outcome.js');
  const changes = createLatestDatasetReloadCoordinator(() => ({
    baseUrl: null,
    datasetId: null,
    selectionIdentity: null,
    source: null
  }));
  // A file is being read when the application is torn down: its change is
  // stopped as a newer choice would stop it, so nothing waits for the read.
  const reading = changes.begin();
  let stopped = 0;
  reading.signal.addEventListener('abort', () => {
    stopped += 1;
  });
  changes.retire();
  assert.equal(stopped, 1);
  assert.equal(reading.signal.aborted, true);
  assert.equal(changes.settled, true);
  await changes.whenSettled();
  assert.throws(() => reading.assertCurrent(), isCancellation);
  // Its owner unwinding afterwards changes nothing; no change begins again.
  reading.finish();
  assert.throws(() => changes.begin(), isCancellation);
  // Retiring with nothing in flight, or twice, is harmless.
  changes.retire();
  assert.equal(stopped, 1);
  const idle = createLatestDatasetReloadCoordinator(() => ({
    baseUrl: null,
    datasetId: null,
    selectionIdentity: null,
    source: null
  }));
  idle.retire();
  assert.equal(idle.settled, true);
  assert.throws(() => idle.begin(), isCancellation);
});
test(
  'publication continuation remains current until a newer runtime actually publishes',
  async () => {
    const { createLatestDatasetPublicationContinuationOwner, createLatestDatasetReloadCoordinator } = await import('../assets/js/app/dataset-reload-outcome.js');
    const source = {};
    let identity = {
      baseUrl: 'anndata://first/',
      datasetId: 'first',
      selectionIdentity: 1,
      source
    };
    const requests = createLatestDatasetReloadCoordinator(() => identity);
    const publications =
      createLatestDatasetPublicationContinuationOwner();
    const requestA = requests.begin();
    const publicationA = publications.publish({ kind: 'dataset-a' });
    const continuationRelease = deferred();
    const events = [];
    const continuationA = (async () => {
      await continuationRelease.promise;
      publicationA.assertCurrent();
      events.push('a:reconciled');
    })();

    identity = {
      ...identity,
      baseUrl: 'anndata://failed-b/',
      datasetId: 'failed-b',
      selectionIdentity: 2
    };
    const requestB = requests.begin();
    assert.equal(requestA.signal.aborted, true);
    assert.equal(requestB.isCurrent(), true);
    assert.equal(publicationA.isCurrent(), true);
    assert.equal(publicationA.signal.aborted, false);

    // B fails before publication: its request can end without touching A's
    // already-live continuation owner.
    continuationRelease.resolve();
    await continuationA;
    assert.deepEqual(events, ['a:reconciled']);

    // A same-identity synthetic publication is still a real replacement.
    const publicationC = publications.publish({ kind: 'synthetic-c' });
    assert.equal(publicationA.signal.aborted, true);
    assert.equal(publicationA.isCurrent(), false);
    assert.equal(publicationC.isCurrent(), true);
    publicationC.assertCurrent();
    assert.throws(
      () => publicationA.assertCurrent(),
      isCancellation
    );
    assert.equal(publicationC.generation, publicationA.generation + 1);
  }
);

for (const runtimeKind of ['dataset', 'synthetic']) {
  test(
    `${runtimeKind} publication reconciles after a newer request fails before publication`,
    async () => {
      const {
        createLatestDatasetPublicationContinuationOwner,
        createLatestDatasetReloadCoordinator,
        handleDatasetReloadFailure
      } = await import('../assets/js/app/dataset-reload-outcome.js');
      const source = {};
      let identity = {
        baseUrl: 'anndata://live-a/',
        datasetId: 'live-a',
        selectionIdentity: 1,
        source
      };
      const requests = createLatestDatasetReloadCoordinator(
        () => identity
      );
      const publications =
        createLatestDatasetPublicationContinuationOwner();
      requests.begin();
      const publicationA = publications.publish({ runtimeKind });
      const reconciliationRelease = deferred();
      const events = [];
      const reconciliation = (async () => {
        await reconciliationRelease.promise;
        publicationA.assertCurrent();
        events.push('a:ui');
        publicationA.assertCurrent();
        events.push('a:state');
        publicationA.assertCurrent();
        events.push('a:terminal');
      })();

      if (runtimeKind === 'dataset') {
        identity = {
          ...identity,
          baseUrl: 'anndata://failed-b/',
          datasetId: 'failed-b',
          selectionIdentity: 2
        };
      }
      const requestB = requests.begin();
      const stagingError = new Error(
        `exact failed ${runtimeKind} replacement`
      );
      const reporterError = new Error(
        `exact failed ${runtimeKind} reporter`
      );
      await assert.rejects(
        handleDatasetReloadFailure({
          error: stagingError,
          transaction: requestB,
          cancel() {
            events.push('b:cancel');
          },
          reportFailure() {
            events.push('b:failure');
            throw reporterError;
          }
        }),
        error => error === stagingError
      );
      assert.equal(stagingError.cause, reporterError);
      assert.equal(publicationA.isCurrent(), true);

      reconciliationRelease.resolve();
      await reconciliation;
      assert.deepEqual(events, [
        'b:failure',
        'a:ui',
        'a:state',
        'a:terminal'
      ]);
    }
  );
}

test('dataset reload identity capture requires one exact explicit shape', async () => {
  const { createLatestDatasetReloadCoordinator } =
    await import('../assets/js/app/dataset-reload-outcome.js');
  for (const [identity, code, keys = {}] of [
    [null, 'record-type'],
    [{ source: null, baseUrl: null, datasetId: null }, 'record-keys', { missingKeys: ['selectionIdentity'] }],
    [{ source: null, baseUrl: null, datasetId: null, selectionIdentity: null, priorDatasetId: null }, 'record-keys', { unexpectedKeys: ['priorDatasetId'] }],
    [{ source: {}, baseUrl: null, datasetId: 'selected', selectionIdentity: 1 }, 'dataset-reload-identity-partial'],
    [{ source: {}, baseUrl: 'anndata://selected/', datasetId: 'selected', selectionIdentity: '1' }, 'dataset-reload-selection-identity'],
  ]) {
    const coordinator = createLatestDatasetReloadCoordinator(
      () => identity
    );
    assert.throws(
      () => coordinator.begin(),
      { code, ...keys }
    );
  }

  const emptyCoordinator = createLatestDatasetReloadCoordinator(
    () => ({
      source: null,
      baseUrl: null,
      datasetId: null,
      selectionIdentity: null
    })
  );
  const empty = emptyCoordinator.begin();
  assert.equal(empty.isCurrent(), true);
  empty.assertCurrent();
});

test('a dataset reload supersession is a superseded cancellation, classified by name alone', () => {
  const exact = cancelled('superseded', 'Dataset reload was superseded by a newer selection.');
  assert.equal(isCancellation(exact), true);
  assert.equal(cancellationKind(exact), 'superseded');
  // An AbortError made elsewhere (the platform's own, a reasonless abort) is
  // a cancellation too: it is never shown as a failure.
  const foreign = new DOMException('signal is aborted without reason', 'AbortError');
  assert.equal(isCancellation(foreign), true);
  assert.equal(cancellationKind(foreign), 'user');
  // A code alone is not one: only the name says so.
  assert.equal(isCancellation({ code: 'CELLUCID_OLD_RELOAD_CANCELLED' }), false);
});

test('reload owner suppresses stale failure reporting and cancels bookkeeping', async () => {
  const {
    createLatestDatasetReloadCoordinator,
    handleDatasetReloadFailure
  } = await import('../assets/js/app/dataset-reload-outcome.js');
  let identity = {
    source: {},
    baseUrl: 'anndata://first/',
    datasetId: 'first',
    selectionIdentity: 1
  };
  const coordinator = createLatestDatasetReloadCoordinator(() => identity);
  const older = coordinator.begin();
  const reported = [];
  const cancelled = [];

  identity = {
    ...identity,
    baseUrl: 'anndata://second/',
    datasetId: 'second',
    selectionIdentity: 2
  };
  coordinator.begin();

  await assert.rejects(
    handleDatasetReloadFailure({
      error: new Error('old payload failed after replacement'),
      transaction: older,
      cancel: () => cancelled.push('old-token'),
      reportFailure: error => reported.push(error)
    }),
    { name: 'AbortError', kind: 'superseded' }
  );
  assert.deepEqual(cancelled, ['old-token']);
  assert.deepEqual(reported, []);
});

test(
  'stale reload preserves exact supersession when bookkeeping cancellation fails',
  async () => {
    const { createLatestDatasetReloadCoordinator, handleDatasetReloadFailure } = await import('../assets/js/app/dataset-reload-outcome.js');
    let identity = {
      source: {},
      baseUrl: 'anndata://first/',
      datasetId: 'first',
      selectionIdentity: 1
    };
    const coordinator = createLatestDatasetReloadCoordinator(() => identity);
    const older = coordinator.begin();
    identity = {
      ...identity,
      baseUrl: 'anndata://second/',
      datasetId: 'second',
      selectionIdentity: 2
    };
    coordinator.begin();
    const cancelError = new Error('exact stale bookkeeping failure');
    let reported = false;

    let supersessionError = null;
    await assert.rejects(
      handleDatasetReloadFailure({
        error: new Error('stale payload failure'),
        transaction: older,
        cancel() {
          throw cancelError;
        },
        reportFailure() {
          reported = true;
        }
      }),
      error => {
        supersessionError = error;
        return isCancellation(error);
      }
    );

    assert.equal(reported, false);
    assert.equal(supersessionError.cause, cancelError);
  }
);

test('published-state settlement gives superseded reloads one cancel and no success', async () => {
  const { settlePublishedDatasetStateOutcome } = await import('../assets/js/app/dataset-reload-outcome.js');

  for (const {
    current,
    outcome
  } of [
    {
      current: true,
      outcome: { status: 'superseded' }
    },
    {
      current: false,
      outcome: { status: 'ready-state-restored' }
    }
  ]) {
    let cancellations = 0;
    let completions = 0;
    const transaction = {
      isCurrent: () => current,
      assertCurrent() {
        if (!current) {
          throw cancelled('superseded',
            'Dataset reload was superseded by a newer selection.'
          );
        }
      }
    };
    await assert.rejects(
      settlePublishedDatasetStateOutcome({
        outcome,
        transaction,
        cancel() {
          cancellations += 1;
        },
        complete() {
          completions += 1;
        }
      }),
      error => isCancellation(error)
    );
    assert.equal(cancellations, 1);
    assert.equal(completions, 0);
  }

  let cancellations = 0;
  let completions = 0;
  for (const status of [
    'ready-state-replaced',
    'ready-state-canceled'
  ]) {
    const readyOutcome = { status };
    const settled = await settlePublishedDatasetStateOutcome({
      outcome: readyOutcome,
      transaction: {
        isCurrent: () => true,
        assertCurrent() {}
      },
      cancel() {
        cancellations += 1;
      },
      complete() {
        completions += 1;
      }
    });
    assert.strictEqual(settled, readyOutcome);
  }
  assert.equal(cancellations, 0);
  assert.equal(completions, 2);

  assert.equal(
    (await import('../assets/js/app/dataset-reload-outcome.js')).settleInitialPublishedDatasetStateOutcome,
    undefined,
    'startup settles its published state through the one reload path'
  );
});

test('a reload stops being current when the identity under it changes, and a superseded one settles its published state as cancelled', async () => {
  const { createLatestDatasetReloadCoordinator, settlePublishedDatasetStateOutcome } = await import('../assets/js/app/dataset-reload-outcome.js');
  let identity = {
    source: {},
    baseUrl: 'anndata://old/',
    datasetId: 'old',
    selectionIdentity: null
  };
  const coordinator = createLatestDatasetReloadCoordinator(
    () => identity
  );
  const transaction = coordinator.begin();
  transaction.assertCurrent();
  identity = {
    source: {},
    baseUrl: 'anndata://new/',
    datasetId: 'new',
    selectionIdentity: null
  };
  assert.equal(transaction.isCurrent(), false);

  const superseded = coordinator.begin();
  const newer = coordinator.begin();
  assert.equal(superseded.signal.aborted, true);
  let cancellations = 0;
  let completions = 0;
  await assert.rejects(
    settlePublishedDatasetStateOutcome({
      outcome: { status: 'ready-state-restored' },
      transaction: superseded,
      cancel() {
        cancellations += 1;
      },
      complete() {
        completions += 1;
      }
    }),
    error => isCancellation(error)
  );
  assert.equal(cancellations, 1);
  assert.equal(completions, 0);
  newer.assertCurrent();
});

test('manual session replacement is a ready state outcome without an error banner', async t => {
  // A session the person loads while the sample's starting view is restored replaces that restore
  // (`superseded`), and Cancel on its progress stops it (`user`): each is a ready outcome of its own, said by
  // nobody, never the "sample view unavailable" error or a console error.
  const { createPublishedDatasetState } = await import('../assets/js/app/dataset/published-state.js');
  const { sha256Hex } = await import('../assets/js/utils/sha256.js');
  const bytes = new TextEncoder().encode('a starting view');
  const descriptor = {
    datasetId: 'shown', identityId: 'shown', selectionRevision: 1, sessionBytes: bytes.length,
    sessionSha256: await sha256Hex(bytes), sessionUrl: 'https://example.test/shown.cellucid-session', sourceType: 'local-demo',
  };
  const said = [];
  const logged = [];
  t.mock.method(console, 'error', (...args) => logged.push(args));
  for (const [kind, status] of [['superseded', 'ready-state-replaced'], ['user', 'ready-state-canceled']]) {
    const owner = createPublishedDatasetState({
      dataSourceManager: { getCurrentStateDescriptor: () => descriptor, getCurrentIdentityId: () => descriptor.identityId },
      sessionSerializer: {
        cancelRestoreAndWait: async () => {},
        restorePublishedDefaultState: async () => { throw cancelled(kind, 'Another session was loaded.'); },
      },
      notifications: { error: message => said.push(message), info: message => said.push(message) },
      getUi: () => ({ refreshUiAfterStateLoad: async () => {} }),
      getPublicationRevision: () => 1,
    });
    assert.deepEqual(
      await owner.restoreAdvertisedDatasetState({ requestStep: async () => bytes, signal: new AbortController().signal }),
      { status },
    );
  }
  await settle();
  assert.deepEqual(said, []);
  assert.deepEqual(logged, []);
});

test('reload failure handling requires exact transaction and handler ownership', async () => {
  const { handleDatasetReloadFailure } =
    await import('../assets/js/app/dataset-reload-outcome.js');
  const error = new Error('candidate failed');
  const transaction = {
    isCurrent: () => true,
    assertCurrent() {}
  };
  await assert.rejects(
    handleDatasetReloadFailure({
      error,
      transaction,
      reportFailure: () => {}
    }),
    { code: 'record-keys' }
  );
  await assert.rejects(
    handleDatasetReloadFailure({
      error,
      transaction,
      cancel: null,
      reportFailure: () => {}
    }),
    { code: 'dataset-reload-failure-handlers' }
  );
  await assert.rejects(
    handleDatasetReloadFailure({
      error,
      transaction,
      cancel: () => {},
      reportFailure: () => {},
      legacyRecovery: true
    }),
    { code: 'record-keys' }
  );
});

test('post-publication UI errors remain truthful ready outcomes', async () => {
  const {
    createDatasetRuntimeRetirementOwner,
    settlePublishedDatasetUi
  } =
    await import('../assets/js/app/dataset-reload-outcome.js');
  let readyFinalizations = 0;
  const ready = await settlePublishedDatasetUi({
    isCurrent: () => true,
    synchronize() {},
    finalize() {
      readyFinalizations++;
    },
    reportFailure: () => assert.fail('ready UI was reported as failed')
  });
  assert.deepEqual(ready, { status: 'ready' });
  assert.equal(readyFinalizations, 1);

  const uiError = new Error('dimension selector render failed');
  const reported = [];
  let impairedFinalizations = 0;
  const impaired = await settlePublishedDatasetUi({
    isCurrent: () => true,
    synchronize() {
      throw uiError;
    },
    finalize() {
      impairedFinalizations++;
    },
    reportFailure: error => reported.push(error)
  });
  assert.equal(impaired.status, 'ready-ui-error');
  assert.equal(impaired.error, uiError);
  assert.deepEqual(reported, [uiError]);
  assert.equal(impairedFinalizations, 1);

  const retirementError = new Error('coordinate cache release failed');
  const retirementReports = [];
  const retirementImpaired = await settlePublishedDatasetUi({
    isCurrent: () => true,
    synchronize() {},
    finalize() {
      throw retirementError;
    },
    reportFailure: error => retirementReports.push(error)
  });
  assert.equal(retirementImpaired.status, 'ready-ui-error');
  assert.equal(retirementImpaired.error, retirementError);
  assert.deepEqual(retirementReports, [retirementError]);

  const combinedReports = [];
  const combined = await settlePublishedDatasetUi({
    isCurrent: () => true,
    synchronize() {
      throw uiError;
    },
    finalize() {
      throw retirementError;
    },
    reportFailure: error => combinedReports.push(error)
  });
  assert.equal(combined.status, 'ready-ui-error');
  assert.ok(combined.error instanceof AggregateError);
  assert.deepEqual(combined.error.errors, [uiError, retirementError]);
  assert.deepEqual(combinedReports, [combined.error]);

  const retirementOwner = createDatasetRuntimeRetirementOwner();
  let successfulClears = 0;
  const successfulResource = {
    clearCache() {
      successfulClears++;
    }
  };
  assert.equal(retirementOwner.retire(successfulResource), true);
  assert.equal(retirementOwner.retire(successfulResource), false);
  assert.equal(successfulClears, 1);

  let failedClears = 0;
  const failedResource = {
    clearCache() {
      failedClears++;
      throw retirementError;
    }
  };
  assert.throws(
    () => retirementOwner.retire(failedResource),
    error => error === retirementError
  );
  assert.equal(retirementOwner.retire(failedResource), false);
  assert.equal(failedClears, 1);

  await assert.rejects(
    settlePublishedDatasetUi({
      isCurrent: () => true,
      synchronize() {},
      finalize() {},
      reportFailure() {},
      fallbackToOldUi: true
    }),
    { code: 'record-keys' }
  );
});

test(
  'superseded published UI synchronization finalizes silently without impaired-controls diagnostics',
  async () => {
    const { settlePublishedDatasetUi } = await import('../assets/js/app/dataset-reload-outcome.js');
    const events = [];
    const outcome = await settlePublishedDatasetUi({
      isCurrent: () => false,
      synchronize() {
        throw cancelled('superseded',
          'Dataset reload was superseded by a newer selection.'
        );
      },
      finalize() {
        events.push('finalize');
      },
      reportFailure() {
        events.push('report');
      }
    });

    assert.deepEqual(outcome, { status: 'superseded' });
    assert.deepEqual(events, ['finalize']);
  }
);

test(
  'superseded published UI synchronization preserves a finalization failure without reporting stale diagnostics',
  async () => {
    const { settlePublishedDatasetUi } = await import('../assets/js/app/dataset-reload-outcome.js');
    const finalizationError = new Error(
      'exact stale publication finalization failure'
    );
    const reports = [];
    const outcome = await settlePublishedDatasetUi({
      isCurrent: () => false,
      synchronize() {
        throw cancelled('superseded',
          'Dataset reload was superseded by a newer selection.'
        );
      },
      finalize() {
        throw finalizationError;
      },
      reportFailure(error) {
        reports.push(error);
      }
    });

    assert.equal(outcome.status, 'superseded');
    assert.equal(outcome.finalizationError, finalizationError);
    assert.deepEqual(reports, []);
  }
);

test('dimension cache invalidation rejects delayed positions without republishing', async () => {
  const manager = new DimensionManager({
    embeddingsMetadata: embeddingsMetadata([['X_umap', 2]])
  });
  const oldPayload = deferred();
  loadsAsReader(manager, () => oldPayload.promise);

  const older = manager.getPositions('X_umap', { showProgress: false });
  manager.clearCache();
  // The replacement declares an embedding of the same id at another path;
  // the delayed payload of the cleared generation still cannot land.
  manager.initFromMetadata(
    embeddingsMetadata([['X_pca', 2], ['X_umap', 2]])
  );
  oldPayload.resolve(new Float32Array([0, 0, 1, 1]));

  await assert.rejects(older, { name: 'AbortError', kind: 'released' });
  assert.equal(manager.normalizedPositionCache.size, 0);
  assert.equal(manager.normTransformCache.size, 0);
  assert.equal(manager.nCells, 0);
});

test('dimension metadata accepts only exact embedding items, defaults, and dimensions', () => {
  const valid = () => embeddingsMetadata([['X_umap', 2], ['X_umap_3d', 3]]);
  const refused = (code, change) => {
    const metadata = valid();
    change(metadata);
    assert.throws(() => new DimensionManager({ embeddingsMetadata: metadata }), { code }, String(change));
  };
  refused('embeddings-metadata-keys', metadata => { delete metadata.defaults; });
  refused('embeddings-metadata-defaults-slots', metadata => { metadata.items = {}; });
  refused('layout-dimension', metadata => { metadata.items.X_umap.dimension = 2.5; });
  refused('layout-dimension', metadata => { metadata.items.X_umap.dimension = '2'; });
  refused('layout-dimension', metadata => { metadata.items.X_umap.dimension = 4; });
  refused('embeddings-metadata-default-dimension', metadata => { metadata.default_dimension = 1; });
  refused('embeddings-metadata-defaults-slots', metadata => { metadata.defaults = { '2d': 'X_umap' }; });
  refused('embeddings-metadata-defaults-slots', metadata => { metadata.defaults['1d'] = 'X_umap'; });
  refused('embeddings-metadata-default-item', metadata => { metadata.defaults['2d'] = 'X_umap_3d'; });
  refused('embeddings-metadata-default-item', metadata => { metadata.defaults['2d'] = 'X_missing'; });
  refused('embeddings-metadata-path', metadata => { metadata.items.X_umap.path = ''; });
  refused('layout-text', metadata => { metadata.items.X_umap.label = ''; });
  refused('embeddings-metadata-item-keys', metadata => { delete metadata.items.X_umap.source; });
  refused('embeddings-metadata-source-columns', metadata => { metadata.items.X_umap.source.columns = [0]; });
  refused('embeddings-metadata-item-keys', metadata => { metadata.items.X_umap.obsm_key = 'X_umap'; });

  // A layout reads the item's obsm route and records the obsm array it was
  // read from.
  const direct = new DimensionManager({
    embeddingsMetadata: embeddingsMetadata([['X_umap', 2]]),
  });
  assert.equal(direct.getLayout('X_umap').path, 'obsm/0/0-1');
  assert.deepEqual(
    direct.getLayout('X_umap').provenance,
    { key: 'X_umap', columns: [0, 1] }
  );
});

test('dimension metadata replacement validates completely before mutation', () => {
  const manager = new DimensionManager({
    embeddingsMetadata: embeddingsMetadata([['X_umap_3d', 3]]),
  });

  // A complete candidate except that 2D has no default.
  const candidate = embeddingsMetadata([['X_umap_1d', 1], ['X_umap', 2]]);
  delete candidate.defaults['2d'];
  assert.throws(
    () => manager.initFromMetadata(candidate),
    { code: 'embeddings-metadata-defaults-slots' }
  );
  assert.deepEqual(manager.getAvailableDimensions(), [3]);
  assert.equal(manager.getDefaultDimension(), 3);
  assert.deepEqual(manager.getEnabledLayoutKeys(), ['X_umap_3d']);
  assert.equal(manager.getDefaultLayoutKey(), 'X_umap_3d');
  assert.equal(manager.hasLayout('X_umap_1d'), false);
  assert.deepEqual(
    manager.getRegisteredLayouts().filter(layout => layout.dimension === 3).map(layout => layout.path),
    ['obsm/0/0-1-2'],
  );
});

test('dimension clear promptly rejects coalesced direct AnnData work without stale success', async t => {
  const decoderStarted = deferred();
  const decoderFinished = deferred();
  const decoderPayload = deferred();
  let decoderCalls = 0;

  installActiveAnnDataAdapter(t, {
    getEmbeddingPayload(path, dimension) {
      // The layout's route and dimension name what is read.
      assert.equal(path, 'obsm/0/0-1');
      assert.equal(dimension, 2);
      decoderCalls++;
      decoderStarted.resolve();
      return decoderPayload.promise.finally(() => decoderFinished.resolve());
    }
  });
  t.after(() => {
    decoderPayload.resolve(new Float32Array([0, 0, 1, 1]));
  });

  const events = captureDownloadNotifications(t);
  const manager = new DimensionManager({
    baseUrl: 'anndata://pending-direct-anndata/',
    embeddingsMetadata: embeddingsMetadata([['X_umap', 2]])
  });

  const first = manager.getPositions('X_umap');
  const second = manager.getPositions('X_umap');
  const observe = promise => promise.then(
    value => ({ status: 'fulfilled', value }),
    error => ({ error, status: 'rejected' })
  );
  const firstObserved = observe(first);
  const secondObserved = observe(second);

  await decoderStarted.promise;
  assert.equal(decoderCalls, 1, 'direct AnnData embedding decode must be shared');
  manager.clearCache();

  // Still pending once nothing but the held decoder is left to run (an idle
  // event loop, not a while): the callers waited for it.
  let promptOutcome = 'still-pending';
  Promise.all([firstObserved, secondObserved]).then(outcome => {
    promptOutcome = outcome;
  });
  await settle();
  assert.notEqual(
    promptOutcome,
    'still-pending',
    'cache clear must reject callers without waiting for a non-abortable decoder'
  );
  for (const outcome of promptOutcome) {
    assert.equal(outcome.status, 'rejected');
    assert.equal(outcome.error?.name, 'AbortError');
  }

  // Positions read from an AnnData file are not a download (the file's reads
  // are in the Transfers panel), so nothing is announced, before or after.
  const terminalKinds = () => events
    .filter(event => ['start', 'complete', 'fail', 'dismiss'].includes(event.kind))
    .map(event => event.kind);
  assert.deepEqual(terminalKinds(), []);

  decoderPayload.resolve(new Float32Array([0, 0, 1, 1]));
  await decoderFinished.promise;
  await Promise.resolve();
  assert.deepEqual(
    terminalKinds(),
    [],
    'late decoder completion must not publish success'
  );
  assert.equal(manager.normalizedPositionCache.size, 0);
  assert.equal(manager.normTransformCache.size, 0);
});

test('concurrent 2D position callers share one normalization transaction', async t => {
  const events = captureDownloadNotifications(t);
  const rawPositions = deferred();
  const loadStarted = deferred();
  const loadKeys = [];
  let loadCalls = 0;

  const manager = new DimensionManager({
    embeddingsMetadata: embeddingsMetadata([['X_umap', 2]])
  });
  loadsAsReader(manager, layoutKey => {
    loadCalls++;
    loadKeys.push(layoutKey);
    loadStarted.resolve();
    return rawPositions.promise;
  });
  t.after(() => {
    rawPositions.resolve(new Float32Array([0, 0, 2, 2]));
  });

  const first = manager.getPositions('X_umap');
  const second = manager.getPositions('X_umap');
  await loadStarted.promise;
  rawPositions.resolve(new Float32Array([0, 0, 2, 2]));

  const [firstPositions, secondPositions] = await Promise.all([first, second]);
  assert.equal(loadCalls, 1, 'raw load must be entered once');
  assert.strictEqual(
    firstPositions,
    secondPositions,
    'all callers must receive the one normalized result'
  );
  assert.deepEqual(loadKeys, ['X_umap']);
  // Positions are read from the AnnData file, not downloaded: no download
  // progress is announced.
  assert.deepEqual(
    events.filter(event => ['start', 'complete', 'fail', 'dismiss'].includes(event.kind)),
    []
  );
});

test('position normalization admits every layout beyond the budget and keeps pinned ones', async () => {
  const metadata = embeddingsMetadata(
    [['X_umap', 2], ['X_umap_3d', 3]],
    { defaultDimension: 2 }
  );
  // A pinned layout no view shows keeps its 24 bytes; 16 more exceed 31, and
  // the budget is a residency policy: the second layout still loads.
  const overBudget = new DimensionManager({
    embeddingsMetadata: metadata,
    maxPositionBytes: 31
  });
  loadsAsReader(overBudget, async layoutKey => (
    layoutKey === 'X_umap_3d'
      ? new Float32Array([0, 0, 0, 1, 1, 1])
      : new Float32Array([0, 0, 1, 1])
  ));
  overBudget.pinLayout('X_umap_3d');
  await overBudget.getPositions('X_umap_3d', { showProgress: false });
  assert.equal(
    (await overBudget.getPositions('X_umap', { showProgress: false })).byteLength,
    16
  );
  assert.ok(overBudget.getResidentPositions('X_umap_3d'), 'the pinned layout stays');

  // What the views show, plus the layout being shown, is never refused --
  // not even above the budget (a browser that reports little memory).
  const shown = new DimensionManager({
    embeddingsMetadata: metadata,
    maxPositionBytes: 15
  });
  loadsAsReader(shown, async () => new Float32Array([0, 0, 1, 1]));
  assert.equal((await shown.getPositions('X_umap', { showProgress: false })).byteLength, 16);

  const exact = new DimensionManager({
    embeddingsMetadata: metadata,
    maxPositionBytes: 16
  });
  const raw2D = new Float32Array([0, 0, 1, 1]);
  loadsAsReader(exact, async () => raw2D);
  const normalized2D = await exact.getPositions('X_umap', { showProgress: false });
  assert.strictEqual(
    normalized2D,
    raw2D,
    'a 2D embedding is normalized in place: no padded or second buffer exists'
  );
  assert.equal(
    normalized2D.byteLength,
    16,
    'raw bytes equal to the configured limit must remain valid'
  );
  assert.deepEqual([...normalized2D], [-1, -1, 1, 1]);
  assert.deepEqual(exact.getNormTransform('X_umap'), { center: [0.5, 0.5, 0], scale: 2 });

  const shared3D = new Float32Array([0, 0, 0, 1, 1, 1]);
  const noCopy = new DimensionManager({
    embeddingsMetadata: metadata,
    maxPositionBytes: shared3D.byteLength
  });
  noCopy.positionCache.set('X_umap_3d', shared3D);
  loadsAsReader(noCopy, async () => shared3D);
  assert.strictEqual(
    await noCopy.getPositions('X_umap_3d', { showProgress: false }),
    shared3D,
    'in-place 3D normalization must count its shared raw/output buffer once'
  );
  assert.equal(
    noCopy.positionCache.has('X_umap_3d'),
    false,
    'no raw copy of a normalized layout stays resident'
  );
  assert.strictEqual(noCopy.getResidentPositions('X_umap_3d'), shared3D);
});

test('position normalization evicts stale dimension buffers before exceeding the cumulative bound', async () => {
  const manager = new DimensionManager({
    embeddingsMetadata: embeddingsMetadata([['X_umap_1d', 1], ['X_umap', 2]]),
    maxPositionBytes: 20
  });
  const rawByLayout = new Map([
    ['X_umap_1d', new Float32Array([0, 1])],
    ['X_umap', new Float32Array([0, 0, 1, 1])]
  ]);
  loadsAsReader(manager, async layoutKey => rawByLayout.get(layoutKey));

  await manager.getPositions('X_umap_1d', { showProgress: false });
  assert.deepEqual([...manager.normalizedPositionCache.keys()], ['X_umap_1d']);

  await manager.getPositions('X_umap', { showProgress: false });
  assert.deepEqual(
    [...manager.normalizedPositionCache.keys()],
    ['X_umap'],
    'the stale 8-byte 1D cache must be evicted before the 16-byte 2D load exceeds 20 bytes'
  );
  assert.ok(
    [...manager.normalizedPositionCache.values()]
      .reduce((bytes, positions) => bytes + positions.byteLength, 0) <= 20
  );

  const protectedManager = new DimensionManager({
    embeddingsMetadata: embeddingsMetadata([['X_umap_1d', 1], ['X_umap', 2]]),
    maxPositionBytes: 20
  });
  loadsAsReader(protectedManager, async layoutKey => rawByLayout.get(layoutKey));
  await protectedManager.getPositions('X_umap_1d', { showProgress: false });
  protectedManager.setViewLayout('snapshot', 'X_umap_1d');
  // 24 bytes is over the 20-byte budget, but it is exactly what the views
  // show plus the layout being shown, which the budget never refuses.
  await protectedManager.getPositions('X_umap', { showProgress: false });
  assert.deepEqual(
    [...protectedManager.normalizedPositionCache.keys()],
    ['X_umap_1d', 'X_umap'],
    'a cache still assigned to a view must not be evicted as stale'
  );
});

test('position loading takes its dimension from the caller, never from the path', async () => {
  // A route's column count does not state the dimension; only the caller does.
  for (const url of [
    'anndata://dataset/obsm/0/0-1',
    'anndata://dataset/obsm/0/0-1-2',
  ]) {
    for (const dimension of [undefined, 0, 4, '2', 2.5, null]) {
      const options = {};
      if (dimension !== undefined) options.dimension = dimension;
      await assert.rejects(
        loadPointsBinary(url, options),
        { code: 'loader-position-dimension' }
      );
    }
  }
});

test('position loading reads only an AnnData dataset, with exactly its own options', async () => {
  await assert.rejects(
    loadPointsBinary('https://cellucid.test/data/obsm/0/0-1', { dimension: 2 }),
    { code: 'loader-anndata-url' }
  );
  await assert.rejects(
    loadPointsBinary('anndata://dataset/obsm/0/0-1', { dimension: 2, expectedBytes: null }),
    { code: 'record-keys' }
  );
});

/** What a dataset change publishes of its own: the address, the data sources' selection, the runtime. */
const PUBLICATION_EFFECTS = new Set(['commit selection', 'commit runtime', 'publish selection', 'synchronize interface', 'restore starting view', 'begin history']);
const published = effects => effects.filter(effect => PUBLICATION_EFFECTS.has(effect) || effect[0] === 'address');
const indexOf = (effects, name) => effects.findIndex(effect => effect === name || effect[0] === name);

test('a dataset change stages everything before it publishes, then publishes, settles the interface and lets the previous source go', async t => {
  const change = datasetChanges(t);
  assert.equal(await change.open(), true);
  assert.deepEqual(change.effects, [
    'ask before replacing',
    // Staged: the data sources' selection and the runtime, the previous starting view stopped, the order the
    // cells are drawn in begun, the GPU's queued work waited for and the cells' GPU stores made and filled,
    // before anything is replaced.
    'stage selection', 'stage runtime', 'stop the previous starting view', 'order the cells', 'wait for the GPU', 'prepare GPU stores',
    'wait for the GPU', 'read whether the GPU refused them', 'send the positions',
    // Published in one step: the address, the selection, the runtime (and the dataset's history).
    ['address', ''], 'commit selection', 'commit runtime', 'open history', 'publish selection',
    // Then the interface settles on it, the previous source is let go, its starting view is read, what Reset
    // returns to is taken from what it opened with, and its history begins from what is shown.
    'synchronize interface', 'finalize previous selection', 'restore starting view', 'capture the opened display', 'begin history',
  ]);
  // The change asks the state for nothing but what it reads: the publication owns what is set on it.
  assert.deepEqual(change.stateAsked, []);
  // The starting view is read under the publication shown: a newer one ends it.
  const [{ requestStep, signal }] = change.requests;
  assert.equal(signal, change.shown().signal);
  let given = null;
  await requestStep('https://x.test/view.cellucid-session', operationSignal => { given = operationSignal; });
  assert.equal(given, change.shown().signal);
});

test('the start\'s dataset stages and reads its starting view as the start\'s steps', async t => {
  const change = datasetChanges(t);
  assert.equal(await change.open(undefined, { startup: true }), true);
  assert.deepEqual(change.effects.filter(effect => effect[0] === 'startup step'), [['startup step', 'dataset']]);
  // The address the page was opened with already names it: unchanged.
  assert.equal(indexOf(change.effects, 'address'), -1);
  await change.requests[0].requestStep('https://x.test/view.cellucid-session', () => {});
  assert.deepEqual(change.effects.at(-1), ['startup step', 'session']);
});

test('a step that fails while the dataset is staged leaves the dataset shown: what was staged is let go, nothing is published', async t => {
  for (const [failing, staged] of [
    ['stage selection', []],
    ['stage runtime', ['discard selection']],
    ['stop the previous starting view', ['retire staged runtime', 'discard selection']],
    ['wait for the GPU', ['retire staged runtime', 'discard selection']],
    ['prepare GPU stores', ['retire staged runtime', 'discard selection']],
    // From here on there are stores made for it: they are let go first.
    ['read whether the GPU refused them', ['release prepared GPU stores', 'retire staged runtime', 'discard selection']],
    ['send the positions', ['release prepared GPU stores', 'retire staged runtime', 'discard selection']],
  ]) {
    const failure = new Error(`${failing} failed`);
    const change = datasetChanges(t, { fail: { [failing]: failure } });
    t.mock.method(console, 'error', () => {});
    // The change fails with its own error, for the control that asked to say.
    await assert.rejects(change.open(), error => error === failure, failing);
    assert.deepEqual(published(change.effects), [], `${failing}: nothing published`);
    const letGo = change.effects.slice(indexOf(change.effects, failing) + 1);
    assert.deepEqual(letGo, staged, failing);
  }
});

test('a failed commit of the selection puts the address back and lets the staged runtime go; a failed runtime commit puts back what was shown', async t => {
  t.mock.method(console, 'error', () => {});
  const refused = new Error('the selection could not be committed');
  const selection = datasetChanges(t, { fail: { 'commit selection': refused } });
  await assert.rejects(selection.open(), error => error === refused);
  assert.deepEqual(selection.effects.slice(indexOf(selection.effects, 'address')), [
    ['address', ''], 'commit selection', ['address', '?dataset=shown'], 'retire staged runtime',
  ]);
  const unpublished = new Error('the runtime could not be published');
  const runtime = datasetChanges(t, { fail: { 'commit runtime': unpublished } });
  await assert.rejects(runtime.open(), error => error === unpublished);
  assert.deepEqual(runtime.effects.slice(indexOf(runtime.effects, 'commit runtime')), [
    'commit runtime', 'restore previous runtime', 'roll back selection', ['address', '?dataset=shown'], 'retire staged runtime',
  ]);
});

test('a change a newer one supersedes while it is staged publishes nothing of its own and lets its stage go', async t => {
  const staging = promiseWithResolvers();
  const change = datasetChanges(t, { hold: { 'stage runtime': staging.promise } });
  const opening = change.open();
  while (indexOf(change.effects, 'stage runtime') < 0) await new Promise(resolve => setImmediate(resolve));
  change.begin();
  staging.resolve();
  await assert.rejects(opening, error => cancellationKind(error) === 'superseded');
  assert.deepEqual(published(change.effects), []);
  assert.deepEqual(change.effects.slice(indexOf(change.effects, 'stage runtime') + 1), ['retire staged runtime', 'discard selection']);
  assert.equal(change.effects.some(effect => effect[0] === 'error notice'), false, 'said by nobody');
});

test('the next cells are shown once the order they are drawn in is there, and a change that stops meanwhile shows nothing', async t => {
  for (const stops of [false, true]) {
    const ordering = promiseWithResolvers();
    const change = datasetChanges(t, { hold: { 'order the cells': ordering.promise } });
    const opening = change.open();
    while (indexOf(change.effects, 'send the positions') < 0) await new Promise(resolve => setImmediate(resolve));
    for (let turn = 0; turn < 5; turn++) await new Promise(resolve => setImmediate(resolve));
    assert.deepEqual(published(change.effects), [], 'the stores are filled, and wait for the order');
    if (stops) {
      // It ends without waiting for the order.
      change.begin();
      await assert.rejects(opening, error => cancellationKind(error) === 'superseded');
      assert.deepEqual(published(change.effects), []);
      assert.equal(change.effects.includes('release prepared GPU stores'), true);
    } else {
      ordering.resolve();
      assert.equal(await opening, true);
      assert.equal(indexOf(change.effects, 'commit runtime') > 0, true);
    }
  }
});

test('the positions of the next cells are sent a part a task, and a change stopped between two parts lets its stores go and sends no more', async () => {
  const controller = new AbortController();
  const did = [];
  let parts = 0;
  const viewer = {
    prepareDrawOrder: async () => {},
    whenGpuIdle: async () => { did.push('idle'); },
    prepareDataStores: (cells, dimension) => did.push(['made for', cells, dimension]),
    settlePreparedDataStores: () => did.push('settled'),
    fillPreparedDataStores: () => {
      parts += 1;
      did.push(`part ${parts}`);
      // Another task's turn comes between two parts.
      setImmediate(() => did.push(`other work after ${parts}`));
      if (parts === 2) setImmediate(() => controller.abort());
      return parts < 5;
    },
    releasePreparedDataStores: () => did.push('released'),
  };
  await assert.rejects(makeStoresAhead(viewer, { positions: new Float32Array(12), dimension: 2 }, {
    signal: controller.signal, assertCurrent: () => controller.signal.throwIfAborted(),
  }));
  assert.deepEqual(did.slice(0, 5), ['idle', ['made for', 6, 2], 'idle', 'settled', 'part 1']);
  assert.equal(did.indexOf('other work after 1') < did.indexOf('part 2'), true, 'the page had a turn between two parts');
  assert.equal(did.includes('part 5'), false, 'nothing is sent for a change that stopped');
  assert.equal(did.filter(effect => effect === 'released').length, 1);
});

test('a publication a newer one supersedes while its interface settles lets the previous source go, then stops', async t => {
  const settling = promiseWithResolvers();
  const change = datasetChanges(t, { hold: { 'synchronize interface': settling.promise } });
  const opening = change.open();
  while (indexOf(change.effects, 'synchronize interface') < 0) await new Promise(resolve => setImmediate(resolve));
  change.supersedePublication();
  settling.resolve();
  await assert.rejects(opening, error => isCancellation(error));
  const after = change.effects.slice(indexOf(change.effects, 'synchronize interface') + 1);
  assert.deepEqual(after, ['finalize previous selection'], 'no starting view, no history of its own');
});

test('showing no dataset stops the previous starting view, publishes the empty runtime, then lets the previous runtime go once the interface settles', async t => {
  const change = datasetChanges(t);
  assert.equal(await change.clear(), true);
  assert.deepEqual(change.effects, [
    'ask before replacing', 'stop the previous starting view', 'stage clear', ['address', ''], 'commit clear', 'publish empty runtime',
    'publish selection', 'settle field interactions', 'synchronize edges', 'reset analyses', 'refresh dataset controls',
    'retire previous runtime', 'finalize previous selection',
  ]);
});

test('isolated local dataset candidates publish one truthful terminal outcome', async t => {
  await t.test('activation failure retires the candidate and preserves the source', async t => {
    const result = await runLocalSelection(t, {
      activateDataset: async () => {
        throw new Error('synthetic activation failure');
      }
    });

    const terminal = result.notificationEvents.filter(
      event => event.kind === 'complete' || event.kind === 'fail'
    );
    assert.deepEqual(
      terminal.map(event => event.kind),
      ['fail']
    );
    assert.match(terminal[0].message, /activation failure/i);
    assert.equal(result.candidate.disconnectCalls, 1);
    assert.equal(result.userSource.candidateCreations, 1);
    assert.equal(result.populateCalls, 0);
    assert.deepEqual(result.browserState.historyReplacements, []);
  });

  await t.test('false activation outcome is never ready and never announced twice', async t => {
    // `false` is the dataset controls saying they have already explained the
    // failure next to the dataset select, so the file's own progress entry is
    // withdrawn rather than failed with a second message.
    const result = await runLocalSelection(t, {
      activateDataset: async () => false
    });

    const terminal = result.notificationEvents.filter(
      event => event.kind === 'complete' || event.kind === 'fail'
    );
    assert.deepEqual(terminal, []);
    assert.equal(
      result.notificationEvents.some(event => event.kind === 'dismiss'),
      true
    );
    assert.equal(result.candidate.disconnectCalls, 1);
    assert.equal(result.populateCalls, 0);
  });

  await t.test('superseded reload dismisses without a failed terminal outcome', async t => {
    const result = await runLocalSelection(t, {
      // A newer choice made while it is activated: it supersedes this one.
      activateDataset: async ({ datasetIntents }) => {
        datasetIntents.begin({ label: 'Opening another…', value: null });
        throw cancelled('superseded',
          'Dataset reload was superseded by a newer selection.'
        );
      }
    });

    const terminal = result.notificationEvents.filter(
      event => event.kind === 'complete' || event.kind === 'fail'
    );
    assert.deepEqual(terminal, []);
    assert.equal(
      result.notificationEvents.some(event => event.kind === 'dismiss'),
      true
    );
    assert.equal(result.candidate.disconnectCalls, 1);
    assert.equal(result.populateCalls, 0);
  });

  await t.test('a cancellation the choice did not ask for is its failure, said on its opening', async t => {
    // Nothing replaced the choice and nobody cancelled it: the file's read was stopped from under it.
    const result = await runLocalSelection(t, {
      loadFromFile: async () => {
        throw cancelled('closed', 'The AnnData file was closed.');
      },
      activateDataset: async () => assert.fail('a file that did not open was activated')
    });
    const terminal = result.notificationEvents.filter(
      event => event.kind === 'complete' || event.kind === 'fail'
    );
    assert.deepEqual(terminal.map(event => [event.kind, event.message]), [['fail', 'The AnnData file was closed.']]);
    assert.equal(result.candidate.disconnectCalls, 1);
    assert.equal(result.populateCalls, 0);
  });

  await t.test('successful activation adopts the isolated candidate', async t => {
    const activations = [];
    // The dataset list never answers after it: the file is open all the same.
    const result = await runLocalSelection(t, {
      activateDataset: async selection => {
        activations.push(selection);
        return true;
      },
      listed: new Promise(() => {})
    });

    const terminal = result.notificationEvents.filter(
      event => event.kind === 'complete' || event.kind === 'fail'
    );
    assert.deepEqual(
      terminal.map(event => event.kind),
      ['complete']
    );
    assert.match(terminal[0].message, /^Opened .+: 2 cells$/);
    assert.equal(result.populateCalls, 1);
    assert.equal(result.candidate.disconnectCalls, 0);
    assert.equal(activations.length, 1);
    assert.equal(activations[0].source, result.candidate);
    assert.deepEqual(
      {
        datasetId: activations[0].datasetId,
        loadMethod: activations[0].loadMethod,
        sourceType: activations[0].sourceType,
      },
      {
        datasetId: 'local',
        loadMethod: DATA_LOAD_METHODS.LOCAL_FILE,
        sourceType: 'local-user',
      }
    );
    assert.deepEqual(result.browserState.historyReplacements, []);
  });
});

/**
 * The Open menu's file input over candidates that read by `loads`, one a
 * choice in turn; `failures` are the failures told, `logged` those logged.
 */
function fileInputPage(t, ...loads) {
  installBrowserStubs(t);
  const events = captureNotifications(t);
  const logged = t.mock.method(debug, 'error', () => {});
  const input = createFileInput();
  const candidates = [];
  const activated = [];
  const registered = {
    createSelectionCandidate() {
      const candidate = {
        datasetId: `file-${candidates.length}`,
        disconnectCalls: 0,
        disconnect() { this.disconnectCalls++; },
        getType: () => 'local-user',
        loadFromFile: loads[candidates.length],
      };
      candidates.push(candidate);
      return candidate;
    },
    disconnect() {},
    getType: () => 'local-user',
  };
  const datasetIntents = createTestDatasetIntents(async datasetId => activated.push(datasetId) > 0);
  initDatasetConnections({
    datasetIntents,
    clearDataset: async () => true,
    openSession: async () => {},
    dom: {
      select: { focus() {} },
      ...createOpenMenuDom({ fileInput: input }),
    },
    dataSourceManager: {
      getCurrentSourceType: () => null,
      onDatasetChange: () => {},
      offDatasetChange: () => {},
      getSource: type => (type === 'local-user' ? registered : null),
      registerSource() {},
      unregisterSource() {},
    },
    noneDatasetValue: '__none__',
    openSession: async () => {},
    populateDatasetDropdown: async () => Object.freeze({ status: 'ready' }),
  });
  return { input, candidates, activated, datasetIntents, logged, failures: () => events.filter(event => event.kind === 'fail').map(event => event.message) };
}

test('local validation failures publish the validator error message exactly', async t => {
  const page = fileInputPage(t, async () => { throw new Error('Zarr archive is missing required .zgroup metadata'); });
  await page.input.select([{ name: 'broken.zarr.zip' }]);
  assert.deepEqual(page.failures(), ['Zarr archive is missing required .zgroup metadata']);
  assert.equal(page.candidates[0].disconnectCalls, 1);
  assert.deepEqual(page.activated, []);
});

test('a file replaced by a newer choice says nothing when its read fails after that', async t => {
  const [begun, slow] = [Promise.withResolvers(), Promise.withResolvers()];
  const page = fileInputPage(t, () => { begun.resolve(); return slow.promise; });
  const older = page.input.select([{ name: 'cells.h5ad' }]);
  await begun.promise;
  page.datasetIntents.begin({ label: 'Loading a sample…', value: 'dataset:local-demo:sample' });
  assert.ok(page.candidates[0].disconnectCalls > 0, 'its read is stopped at once');
  await older;
  slow.reject(new Error('The file could not be read.'));
  await settle();
  assert.deepEqual(page.failures(), []);
  assert.equal(page.logged.mock.callCount(), 0);
  assert.deepEqual(page.activated, []);
});

test('connection analytics expose only exact current load methods', () => {
  // The browser opens a file, a ZIP archive or a folder, whatever format it holds.
  assert.equal(
    DATA_LOAD_METHODS.LOCAL_ZIP,
    'local-user-zip'
  );
  assert.equal(
    DATA_LOAD_METHODS.LOCAL_FOLDER,
    'local-user-folder'
  );
  assert.deepEqual(
    Object.keys(DATA_LOAD_METHODS)
      .filter(key => key.startsWith('LOCAL_')),
    ['LOCAL_FILE', 'LOCAL_ZIP', 'LOCAL_FOLDER']
  );
  assert.equal(
    Object.values(DATA_LOAD_METHODS)
      .some(method => method.includes('disconnect')),
    false
  );
});

test('disconnect controls clear only their connection and never choose science', async t => {
  for (const connection of [
    {
      disconnectButtonKey: 'remoteDisconnectBtn',
      disconnectContainerKey: 'remoteDisconnectContainer',
      targetKey: 'remoteConnectionTarget',
      initialHref:
        'https://cellucid.test/?remote=https%3A%2F%2Fserver.test%2F',
      sourceType: 'remote',
    },
    {
      disconnectButtonKey: 'dataLinkDisconnectBtn',
      disconnectContainerKey: 'dataLinkDisconnectContainer',
      targetKey: 'dataLinkConnectionTarget',
      initialHref: 'https://cellucid.test/?data=gh%3Aowner%2Frepository',
      sourceType: 'link',
    },
  ]) {
    await t.test(connection.sourceType, async t => {
      const browserState = installBrowserStubs(t, connection.initialHref);
      const notificationEvents = captureNotifications(t);
      const disconnectButton = createButton();
      const disconnectContainer = { hidden: false };
      const target = { textContent: '', dataset: {} };
      const dom = {
        select: { focus() {} },
        [connection.disconnectButtonKey]: disconnectButton,
        [connection.disconnectContainerKey]: disconnectContainer,
        [connection.targetKey]: target,
      };
      let disconnectCalls = 0;
      let populateCalls = 0;
      let clearCalls = 0;
      const sourceLookups = [];
      const createConnectionSource = connected => ({
        async connect() {},
        createConnectionCandidate() {
          return createConnectionSource(false);
        },
        disconnect() {
          disconnectCalls++;
        },
        getConnectionInfo() {
          return connection.sourceType === 'remote'
            ? {
                status: connected ? 'connected' : 'disconnected',
                url: connected ? 'https://server.test/' : null,
              }
            : {
                connected,
                inputPath: connected ? 'owner/repository' : null,
              };
        },
        getAddressLocator() {
          return connected ? 'owner/repository' : null;
        },
        getType() {
          return connection.sourceType;
        },
        async listDatasets() {
          return [];
        },
      });
      const connectionSource = createConnectionSource(true);
      const sources = new Map([
        [connection.sourceType, connectionSource],
      ]);
      let currentSourceType = connection.sourceType;

      initDatasetConnections({
        datasetIntents: createTestDatasetIntents(async () => {
          assert.fail('disconnect must not activate a dataset');
        }),
        clearDataset: async () => {
          clearCalls++;
          currentSourceType = null;
          return true;
        },
        dom,
        dataSourceManager: {
          getCurrentSourceType: () => currentSourceType,
          onDatasetChange: () => {},
          offDatasetChange: () => {},
          getSource(type) {
            sourceLookups.push(type);
            return sources.get(type) ?? null;
          },
          registerSource(type, source) {
            sources.set(type, source);
          },
          unregisterSource(type) {
            sources.delete(type);
          },
        },
        populateDatasetDropdown() {
          populateCalls++;
          return Object.freeze({ status: 'ready' });
        },
        noneDatasetValue: '__none__',
        openSession: async () => {},
      });

      await disconnectButton.activate();

      assert.equal(disconnectCalls, 1);
      assert.equal(disconnectContainer.hidden, true);
      assert.deepEqual([target.textContent, target.dataset.fullText, disconnectButton.attributes['aria-description']], ['', '', '']);
      assert.deepEqual(sourceLookups, [connection.sourceType]);
      assert.equal(clearCalls, 1);
      assert.equal(populateCalls, 1);
      assert.notEqual(
        sources.get(connection.sourceType),
        connectionSource
      );
      const successes = notificationEvents.filter(
        event => event.kind === 'success'
      );
      assert.equal(successes.length, 1);
      assert.match(successes[0].message, /disconnected/i);
      assert.equal(browserState.historyReplacements.length, 0);
      assert.equal(
        globalThis.window.location.href,
        connection.initialHref
      );
    });
  }
});

test('File… opens the file input, and a Zarr ZIP picked there is read as an archive', async t => {
  installBrowserStubs(t);
  const notificationEvents = captureNotifications(t);
  const input = createFileInput();
  const openMenu = createOpenMenuDom({ fileInput: input });
  const archive = { name: 'portable.zarr.zip' };
  let selectedFiles = null;
  let activation = null;
  const metadata = {
    id: 'portable',
    name: 'portable.zarr',
    stats: { n_cells: 3 }
  };
  const userSource = {
    datasetId: 'portable',
    disconnect() {},
    // The archive's reader, as `LocalUserDirDataSource.getAnnDataSource()` gives it: every cell open.
    getAnnDataSource: () => ({ getCellSubset: () => ({ nObs: metadata.stats.n_cells, kept: null }) }),
    getType: () => 'local-user',
    async loadFromFile(file) {
      selectedFiles = [file];
      return metadata;
    }
  };
  const registeredSource = {
    createSelectionCandidate: () => userSource,
    disconnect() {},
    getType: () => 'local-user',
  };
  const sources = new Map([['local-user', registeredSource]]);

  initDatasetConnections({
    datasetIntents: createTestDatasetIntents(async (
      datasetId,
      sourceType,
      loadMethod,
      source
    ) => {
      activation = { datasetId, loadMethod, source, sourceType };
      sources.set(sourceType, source);
      return true;
    }),
    clearDataset: async () => true,
    dom: {
      select: { focus() {} },
      ...openMenu
    },
    dataSourceManager: {
      getCurrentSourceType: () => null,
      onDatasetChange: () => {},
      offDatasetChange: () => {},
      getSource: type => sources.get(type) ?? null,
      registerSource(type, source) {
        sources.set(type, source);
      },
      unregisterSource(type) {
        sources.delete(type);
      },
    },
    noneDatasetValue: '__none__',
    openSession: async () => {},
    populateDatasetDropdown: async () =>
      Object.freeze({ status: 'ready' }),
  });

  openMenu.userDataFileItem.activate();
  assert.equal(input.pickerClicks, 1);
  await input.select([archive]);

  assert.deepEqual(selectedFiles, [archive]);
  assert.deepEqual(activation, {
    datasetId: 'portable',
    loadMethod: DATA_LOAD_METHODS.LOCAL_ZIP,
    source: userSource,
    sourceType: 'local-user',
  });
  assert.equal(input.value, '');
  assert.deepEqual(
    notificationEvents
      .filter(event => event.kind === 'complete' || event.kind === 'fail')
      .map(event => event.kind),
    ['complete']
  );
});

test('browser local-data wiring invokes only portable current transports', async t => {
  installBrowserStubs(t);
  const notificationEvents = captureNotifications(t);
  const fileInput = createFileInput();
  const folderInput = createFileInput();
  const calls = [];
  const activations = [];
  function createUserSource() {
    const loaded = (kind, value, source) => {
      calls.push([kind, value]);
      source.datasetId = kind;
      return { id: kind, name: kind, stats: { n_cells: 1 } };
    };
    return {
      datasetId: null,
      createSelectionCandidate: createUserSource,
      disconnect() {},
      // The file's reader, as `LocalUserDirDataSource.getAnnDataSource()` gives it: every cell open.
      getAnnDataSource: () => ({ getCellSubset: () => ({ nObs: 1, kept: null }) }),
      getType: () => 'local-user',
      async loadFromFile(file) {
        return loaded(file.name.endsWith('.h5ad') ? 'h5ad' : 'zarr-archive', file, this);
      },
      async loadFromFolder(files) {
        return loaded('zarr-folder', files, this);
      },
    };
  }
  const sources = new Map([['local-user', createUserSource()]]);

  initDatasetConnections({
    datasetIntents: createTestDatasetIntents(async (
      datasetId,
      sourceType,
      loadMethod,
      source
    ) => {
      activations.push({
        datasetId,
        loadMethod,
        source,
        sourceType,
      });
      sources.set(sourceType, source);
      return true;
    }),
    clearDataset: async () => true,
    dom: {
      select: { focus() {} },
      ...createOpenMenuDom({ fileInput, folderInput }),
    },
    dataSourceManager: {
      getCurrentSourceType: () => null,
      onDatasetChange: () => {},
      offDatasetChange: () => {},
      getSource: type => sources.get(type) ?? null,
      registerSource(type, source) {
        sources.set(type, source);
      },
      unregisterSource(type) {
        sources.delete(type);
      },
    },
    populateDatasetDropdown: async () =>
      Object.freeze({ status: 'ready' }),
    noneDatasetValue: '__none__',
    openSession: async () => {},
  });

  const h5adFile = { name: 'direct.h5ad' };
  const folderFiles = [
    { name: '.zgroup', webkitRelativePath: 'direct.zarr/.zgroup' },
    { name: '.zattrs', webkitRelativePath: 'direct.zarr/obs/.zattrs' },
  ];
  const archiveFile = { name: 'direct.zarr.zip' };

  // One file input takes both kinds of file; what was picked decides how it
  // is read.
  await fileInput.select([h5adFile]);
  await folderInput.select(folderFiles);
  await fileInput.select([archiveFile]);

  assert.deepEqual(
    calls.map(([kind]) => kind),
    ['h5ad', 'zarr-folder', 'zarr-archive']
  );
  assert.equal(calls[0][1], h5adFile);
  assert.deepEqual(calls[1][1], folderFiles);
  assert.equal(calls[2][1], archiveFile);
  assert.deepEqual(
    activations.map(({ datasetId, loadMethod }) => [
      datasetId,
      loadMethod,
    ]),
    [
      ['h5ad', 'local-user-file'],
      ['zarr-folder', 'local-user-folder'],
      ['zarr-archive', 'local-user-zip'],
    ]
  );
  // Each opened, and said so.
  assert.deepEqual(
    notificationEvents.filter(event => event.kind === 'complete' || event.kind === 'fail').map(event => [event.kind, event.message]),
    [['complete', 'Opened h5ad: 1 cell'], ['complete', 'Opened zarr-folder: 1 cell'], ['complete', 'Opened zarr-archive: 1 cell']]
  );
});

test('a cancellation ends a dataset change in silence only as its own stop; any other is its failure, in the cancellation\'s words', async () => {
  const { isChangeStop, unaskedStopFailure } = await import('../assets/js/app/dataset-reload-outcome.js');
  const closed = cancelled('closed', 'The AnnData file was closed.');
  // Stopped (a newer choice, its Cancel, the page): its stop, whatever stopped what under it.
  assert.equal(isChangeStop(closed, true), true);
  // Not stopped: something under it stopped, and the change failed; the person's own stop is not that.
  assert.equal(isChangeStop(closed, false), false);
  assert.equal(isChangeStop(cancelled('user', 'Sign-in was dismissed.'), false), true);
  assert.equal(isChangeStop(new Error('The file is not an AnnData file.'), true), false);
  const failure = unaskedStopFailure(closed);
  assert.equal(isCancellation(failure), false);
  assert.equal(failure.code, 'dataset-change-stopped');
  assert.equal(failure.message, 'The AnnData file was closed.');
  assert.equal(failure.cause, closed);
});

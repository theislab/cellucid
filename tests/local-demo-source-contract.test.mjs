/**
 * The Sample dataset list (`LocalDemoDataSource`): the AnnData dataset
 * catalog the page names, listed by its entries alone and opened when
 * chosen; and what a rejected catalog leaves usable.
 */
import './helpers/anndata-reader-in-process.mjs';
import assert from 'node:assert/strict';
import test from 'node:test';

import { getNotificationCenter } from '../assets/js/app/notification-center.js';
import { getOpeningProgress } from '../assets/js/data/opening-progress.js';
import { initDatasetConnections } from '../assets/js/app/ui/modules/dataset-connections.js';
import { createOpenMenuDom } from './helpers/open-menu-dom.mjs';
import { createTestDatasetIntents } from './helpers/dataset-intents.mjs';
import { DATA_CONFIG } from '../assets/js/data/sample-catalog-config.js';
import {
  DataSourceManager,
} from '../assets/js/data/data-source-manager.js';
import { LocalDemoDataSource } from '../assets/js/data/local-demo-source.js';
import { AnnDataCatalog } from '../assets/js/data/sources/anndata-catalog.js';
import { serveFixtureHost } from './helpers/fixture-web-host.mjs';
import { onVirtualTime, settle } from './helpers/virtual-time.mjs';

const BASE = 'https://catalog.cellucid.test/anndata/';
const FIXTURES = new URL('./fixtures/cellucid-ready/', import.meta.url);
const SESSION_SHA = 'b'.repeat(64);

function quiet(t) {
  const { log, warn } = console;
  console.log = () => {};
  console.warn = () => {};
  t.after(() => {
    console.log = log;
    console.warn = warn;
  });
}

function serveCatalog(t, catalog) {
  return serveFixtureHost(t, {
    prefix: BASE,
    root: FIXTURES,
    files: new Map([['datasets.json', JSON.stringify(catalog)]]),
  });
}

const CATALOG = Object.freeze({
  schema: 2,
  default: 'tiny-ready',
  datasets: [
    {
      id: 'tiny-ready',
      path: 'ready.zarr/',
      session: { path: 'tiny-ready.cellucid-session', bytes: 7, sha256: SESSION_SHA },
    },
  ],
});

test('an unconfigured page has no sample list, and a misconfigured one says how to configure it', async () => {
  const unconfigured = new LocalDemoDataSource(null, null);
  assert.equal(await unconfigured.isAvailable(), false);
  const misconfigured = new LocalDemoDataSource(null, new Error('Sample dataset configuration: exactly one meta'));
  await assert.rejects(misconfigured.isAvailable(), { code: 'sample-catalog-misconfigured' });
  assert.throws(() => new LocalDemoDataSource('https://x.test/no-slash'), { code: 'demo-base-url' });
});

test('the samples are listed as their catalog lists them: no sample\'s file is read', async t => {
  quiet(t);
  const host = serveCatalog(t, {
    ...CATALOG, datasets: [{ ...CATALOG.datasets[0], name: 'Tiny sample', cells: 6, dimensions: [2] }, { id: 'missing', path: 'missing.h5ad' }],
  });
  const source = new LocalDemoDataSource(BASE, null);
  assert.equal(await source.isAvailable(), true);
  assert.equal(await source.getDefaultDatasetId(), 'tiny-ready');
  assert.equal(await source.hasDataset('tiny-ready'), true);
  assert.equal(await source.hasDataset('other'), false);
  assert.deepEqual((await source.listDatasets()).map(({ id, name, stats, dimensions }) => [id, name, stats.n_cells, dimensions]), [
    ['tiny-ready', 'Tiny sample', 6, [2]],
    // Its entry does not say: it is listed by its name, and its opening says what its file is.
    ['missing', 'missing', null, null],
  ]);
  assert.deepEqual(host.requests.map(request => request.url), [`${BASE}datasets.json`]);
  assert.equal(source.getStateDescriptor('tiny-ready').sessionUrl, `${BASE}tiny-ready.cellucid-session`);
  await assert.rejects(source.getMetadata('missing'), { code: 'host-no-such-file' });
});

test('the page\'s first dataset and the sample list wait for one answer: a short drop of the connection as the page starts loses neither', async t => {
  // Only the list is asked again when the connection is back; the dataset the page starts with is not.
  quiet(t);
  serveCatalog(t, CATALOG);
  const served = globalThis.fetch;
  let online = true;
  let asked = 0;
  globalThis.fetch = async (...request) => {
    asked++;
    if (!online) throw new TypeError('Failed to fetch');
    return served(...request);
  };
  const navigator = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  Object.defineProperty(globalThis, 'navigator', { configurable: true, get: () => ({ onLine: online }) });
  t.after(() => {
    globalThis.fetch = served;
    if (navigator) Object.defineProperty(globalThis, 'navigator', navigator);
    else delete globalThis.navigator;
  });
  const startOffline = offlineMs => onVirtualTime(async time => {
    asked = 0;
    online = false;
    time.after(offlineMs, () => { online = true; });
    const source = new LocalDemoDataSource(BASE, null);
    const [first, listed] = await Promise.allSettled([source.getDefaultDatasetId(), source.listDatasets()]);
    return { first, listed, asked };
  });
  const short = await startOffline(2_000);
  assert.equal(short.first.value, 'tiny-ready');
  assert.deepEqual(short.listed.value.map(entry => entry.id), ['tiny-ready']);
  const long = await startOffline(3_600_000);
  assert.deepEqual([long.first.reason.code, long.listed.reason.code], ['host-offline', 'host-offline']);
  assert.deepEqual([short.asked, long.asked], [2, 2]);
});

test('choosing a sample opens its file once; its default view and AnnData source follow', async t => {
  quiet(t);
  serveCatalog(t, CATALOG);
  const source = new LocalDemoDataSource(BASE, null);
  assert.throws(() => source.getBaseUrl('tiny-ready'), { code: 'sample-dataset-not-open' });
  const metadata = await source.getMetadata('tiny-ready');
  assert.equal(metadata.id, 'tiny-ready');
  assert.equal(metadata.source.name, 'Example lab', 'the file names its source');
  assert.equal(source.getBaseUrl('tiny-ready'), 'anndata://tiny-ready/');
  assert.equal(source.datasetId, 'tiny-ready');
  const annData = source.getAnnDataSource('tiny-ready');
  assert.equal(annData.getType(), 'anndata');
  assert.equal(annData.format, 'zarr');
  assert.strictEqual(await source.getMetadata('tiny-ready'), metadata, 'opened once');
  assert.deepEqual(source.getStateDescriptor('tiny-ready'), {
    sessionUrl: `${BASE}tiny-ready.cellucid-session`,
    sessionBytes: 7,
    sessionSha256: SESSION_SHA,
  });
  await assert.rejects(source.getMetadata('missing'), {
    code: 'sample-no-such-dataset', message: 'The samples hold no such dataset now; it may have been renamed or taken out.',
  });
  source.releaseExcept(new Set());
  assert.equal(source.getAnnDataSource('tiny-ready'), null, 'another source shown releases it');
});

test('a refresh reads the catalog again while the dataset shown stays readable', async t => {
  quiet(t);
  const host = serveCatalog(t, CATALOG);
  const source = new LocalDemoDataSource(BASE, null);
  await source.getMetadata('tiny-ready');
  const shown = source.getAnnDataSource('tiny-ready');
  source.refresh();
  assert.strictEqual(source.getAnnDataSource('tiny-ready'), shown);
  await source.listDatasets();
  assert.equal(host.requests.filter(request => request.url.endsWith('/datasets.json')).length, 2);
  source.releaseExcept(new Set(['tiny-ready']));
  assert.strictEqual(source.getAnnDataSource('tiny-ready'), shown, 'the shown dataset is kept');
  source.releaseExcept(new Set());
  assert.equal(source.getAnnDataSource('tiny-ready'), null);
});

test('an older choice given up, drawn to its end or listed again never takes what a newer choice opens', async t => {
  quiet(t);
  const [first, second] = ['tiny-ready', 'other-dataset'];
  const samples = () => {
    serveCatalog(t, { ...CATALOG, datasets: [...CATALOG.datasets, { id: second, path: 'other-id.h5ad' }] });
    const manager = new DataSourceManager();
    const source = new LocalDemoDataSource(BASE, null);
    manager.registerSource('local-demo', source);
    return { manager, source, stage: id => manager.stageDatasetSelection('local-demo', id, { signal: new AbortController().signal }) };
  };
  /** The moment a catalog begins to open `id`: nothing of the file is read yet. */
  const begun = (t, id) => new Promise(resolve => {
    const { open } = AnnDataCatalog.prototype;
    t.mock.method(AnnDataCatalog.prototype, 'open', function begin(datasetId, ...rest) {
      const opening = open.call(this, datasetId, ...rest);
      if (datasetId === id) resolve();
      return opening;
    });
  });
  const show = (manager, stage) => {
    const publication = manager.commitDatasetSelection(stage);
    manager.publishDatasetSelection(publication);
    return () => manager.finalizeDatasetSelection(publication);
  };

  await t.test('given up while the newer one still opens', async t => {
    const { manager, source, stage } = samples();
    const older = await stage(first);
    const underWay = begun(t, second);
    const newer = stage(second);
    await underWay;
    manager.discardDatasetSelection(older);
    show(manager, await newer)();
    assert.notEqual(source.getAnnDataSource(second), null);
    assert.equal(source.getAnnDataSource(first), null, 'the older one is given back');
  });

  await t.test('drawn to its end while the newer one opens, or goes back to the one before', async () => {
    const { manager, source, stage } = samples();
    show(manager, await stage(first))();
    const before = source.getAnnDataSource(first);
    const finish = show(manager, await stage(second));
    // Chosen again while the other is drawn: open already, and it stays so.
    const back = await stage(first);
    finish();
    assert.strictEqual(source.getAnnDataSource(first), before);
    show(manager, back)();
    assert.strictEqual(source.getAnnDataSource(first), before);
    assert.equal(source.getAnnDataSource(second), null, 'what nothing needs any more is given back');
  });

  await t.test('the samples listed again, twice, while one opens', async t => {
    const { manager, source, stage } = samples();
    const underWay = begun(t, first);
    const opening = stage(first);
    await underWay;
    source.refresh();
    await source.getDefaultDatasetId();
    source.refresh();
    const staged = await opening;
    assert.notEqual(source.getAnnDataSource(first), null);
    manager.discardDatasetSelection(staged);
    assert.equal(source.getAnnDataSource(first), null, 'given up, it is released with its catalog');
    assert.deepEqual(source._retired, []);
  });
});

test('a catalog that could not be read is kept as failed until a refresh asks for it again', async t => {
  quiet(t);
  const files = new Map();
  const host = serveFixtureHost(t, { prefix: BASE, root: FIXTURES, files });
  const source = new LocalDemoDataSource(BASE, null);
  const error = await source.listDatasets().catch(failure => failure);
  assert.equal(error.code, 'fetch-no-such-resource');
  const asked = host.requests.length;
  for (const ask of ['listDatasets', 'getDefaultDatasetId', 'isAvailable']) {
    assert.strictEqual(await source[ask]().catch(failure => failure), error, ask);
  }
  assert.equal(host.requests.length, asked, 'the failure is kept until the person asks again');
  files.set('datasets.json', JSON.stringify(CATALOG));
  source.refresh();
  assert.deepEqual((await source.listDatasets()).map(each => each.id), ['tiny-ready']);
});

function identity(id, name, cells) {
  return {
    id,
    name,
    description: `${name} description`,
    stats: {
      n_cells: cells,
      n_genes: 2,
      n_obs_fields: 0,
      n_categorical_fields: 0,
      n_continuous_fields: 0,
      has_connectivity: false,
      n_edges: null,
    },
    embeddings: {
      default_dimension: 2,
      defaults: { '2d': 'X_umap' },
      items: {
        X_umap: {
          label: 'X_umap',
          dimension: 2,
          path: 'obsm/0/0-1',
          source: { key: 'X_umap', columns: [0, 1] },
        },
      },
    },
    obs_fields: [],
  };
}

test(
  'a rejected sample catalog leaves explicit H5AD, Zarr ZIP, Zarr folder, and server loaders usable',
  async t => {
    const originalCatalogUrl = DATA_CONFIG.SAMPLE_CATALOG_URL;
    const originalFetch = globalThis.fetch;
    const originalDocument = globalThis.document;
    const originalHistory = globalThis.history;
    const originalWindow = globalThis.window;
    const notifications = getNotificationCenter();
    const originalNotifications = {
      complete: notifications.complete,
      dismiss: notifications.dismiss,
      fail: notifications.fail,
      loading: notifications.loading,
    };
    t.after(() => {
      DATA_CONFIG.SAMPLE_CATALOG_URL = originalCatalogUrl;
      globalThis.fetch = originalFetch;
      if (originalDocument === undefined) delete globalThis.document;
      else globalThis.document = originalDocument;
      if (originalHistory === undefined) delete globalThis.history;
      else globalThis.history = originalHistory;
      if (originalWindow === undefined) delete globalThis.window;
      else globalThis.window = originalWindow;
      Object.assign(notifications, originalNotifications);
    });

    DATA_CONFIG.SAMPLE_CATALOG_URL =
      'https://catalog.cellucid.test/anndata/';
    globalThis.window = {
      addEventListener() {},
      location: {
        href: 'https://catalog.cellucid.test/index.html',
        origin: 'https://catalog.cellucid.test',
        search: '',
      },
    };
    // A catalog that does not state its schema: refused as a whole.
    let invalidIdentityRequests = 0;
    globalThis.fetch = async input => {
      const url = String(input);
      if (url === 'https://catalog.cellucid.test/anndata/datasets.json') {
        invalidIdentityRequests++;
        return new Response(JSON.stringify({
          default: 'rejected',
          datasets: [{ id: 'rejected', path: 'rejected.h5ad' }],
        }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      return new Response('', { status: 404 });
    };

    const failingCatalogManager = new DataSourceManager();
    await failingCatalogManager.initialize();
    assert.equal(invalidIdentityRequests, 0, 'registering the source reads nothing');
    const firstPass = await failingCatalogManager.getAllDatasets();
    const firstDemoFailure = firstPass.find(
      entry => entry.sourceType === 'local-demo'
    );
    assert.equal(firstDemoFailure.error.code, 'catalog-keys');
    assert.deepEqual(firstDemoFailure.datasets, []);
    assert.equal(invalidIdentityRequests, 1);
    const secondPass = await failingCatalogManager.getAllDatasets();
    assert.equal(
      secondPass.find(entry => entry.sourceType === 'local-demo').error,
      firstDemoFailure.error,
      'the rejected catalog must be republished from cache, never re-fetched'
    );
    assert.equal(invalidIdentityRequests, 1);
    assert.equal(failingCatalogManager.getCurrentDatasetId(), null);

    const localMetadata = identity('local-user', 'Local H5AD', 2);
    const zarrMetadata = identity(
      'local-user',
      'Local Zarr ZIP',
      3
    );
    const folderMetadata = identity(
      'local-user',
      'Local Zarr folder',
      4
    );
    const localCandidates = [];

    function createLocalCandidate() {
      let activeMetadata = null;
      const candidate = {
        datasetId: 'local-user',
        disconnectCalls: 0,
        createSelectionCandidate: createLocalCandidate,
        // Its reader, asked for how many cells opened: none here, so all of them.
        getAnnDataSource: () => null,
        disconnect() {
          this.disconnectCalls++;
        },
        getBaseUrl(datasetId) {
          assert.equal(datasetId, 'local-user');
          return 'anndata://local-user/';
        },
        async getMetadata(datasetId) {
          assert.equal(datasetId, 'local-user');
          assert.ok(activeMetadata);
          return activeMetadata;
        },
        getType() {
          return 'local-user';
        },
        async isAvailable() {
          return false;
        },
        async listDatasets() {
          return [];
        },
        async loadFromFile(file) {
          if (file.name === 'broken.h5ad') throw new Error('not an HDF5 file');
          assert.ok(['working.h5ad', 'working.zarr.zip'].includes(file?.name));
          activeMetadata = file.name === 'working.h5ad' ? localMetadata : zarrMetadata;
          return activeMetadata;
        },
        async loadFromFolder(files) {
          assert.deepEqual(
            Array.from(files, file => file.webkitRelativePath),
            ['working.zarr/.zgroup', 'working.zarr/.zmetadata']
          );
          activeMetadata = folderMetadata;
          return activeMetadata;
        },
      };
      localCandidates.push(candidate);
      return candidate;
    }

    const manager = new DataSourceManager();
    const localSource = createLocalCandidate();
    manager.registerSource('local-user', localSource);
    await manager.initialize();
    assert.equal(manager.getCurrentDatasetId(), null);

    // A rejected sample catalog is that catalog's failure. Enumerating sources
    // still succeeds, so every explicit local loader below stays reachable.
    const catalogPass = await manager.getAllDatasets();
    const rejectedEntry = catalogPass.find(
      entry => entry.sourceType === 'local-demo'
    );
    assert.equal(rejectedEntry.error.code, 'catalog-keys');
    const rejectedCatalogError = rejectedEntry.error;
    assert.equal(
      catalogPass.some(entry => entry.sourceType === 'local-user'),
      false,
      'an unavailable local source stays omitted rather than reported failed'
    );
    const requestsAfterCatalogRejection = invalidIdentityRequests;
    assert.equal(
      (await manager.getAllDatasets()).find(
        entry => entry.sourceType === 'local-demo'
      ).error,
      rejectedCatalogError
    );
    assert.equal(manager.getCurrentDatasetId(), null);
    assert.equal(manager.getCurrentSourceType(), null);
    assert.ok(manager.getSource('local-demo'));
    assert.ok(manager.getSource('link'));
    assert.equal(manager.getSource('local-user'), localSource);
    assert.equal(
      invalidIdentityRequests,
      requestsAfterCatalogRejection,
      'the rejected configured sample must not be retried and republished'
    );

    const createButton = () => {
      const listeners = new Map();
      return {
        disabled: false,
        listeners,
        textContent: '',
        setAttribute() {},
        addEventListener(type, listener) {
          listeners.set(type, listener);
        },
      };
    };
    const createInput = (value = '') => {
      const listeners = new Map();
      return {
        disabled: false,
        listeners,
        value,
        addEventListener(type, listener) {
          listeners.set(type, listener);
        },
        click() {},
      };
    };
    const select = {
      disabled: true,
      focusCalls: 0,
      focus() {
        this.focusCalls++;
      },
    };
    const fileInput = createInput();
    const folderInput = createInput();
    globalThis.document = { addEventListener() {} };
    globalThis.window = {
      addEventListener() {},
      innerHeight: 800,
      location: {
        href: 'https://cellucid.test/?dataset=rejected',
        search: '?dataset=rejected',
      },
    };
    const notificationEvents = [];
    // How each opening ended, as the opening progress publishes it.
    const openingOutcomes = [];
    const stopOutcomes = getOpeningProgress().subscribe(snapshot => {
      if (snapshot !== null && snapshot.state !== 'running' && openingOutcomes.at(-1)?.id !== snapshot.id) {
        openingOutcomes.push({ id: snapshot.id, state: snapshot.state });
      }
    });
    t.after(stopOutcomes);
    notifications.loading = message => {
      const id = `dataset-load-${notificationEvents.length}`;
      notificationEvents.push(['loading', id, message]);
      return id;
    };
    notifications.complete = (id, message) => {
      notificationEvents.push(['complete', id, message]);
    };
    notifications.dismiss = id => {
      notificationEvents.push(['dismiss', id]);
    };
    notifications.fail = (id, message) => {
      notificationEvents.push(['fail', id, message]);
    };

    const activatedMetadata = [];
    // What a dataset already shown still waits for before its change has ended.
    let changeEnds = Promise.resolve();
    const activateDataset = async (
      datasetId,
      sourceType,
      loadMethod,
      source
    ) => {
      const stage = await manager.stageDatasetSelection(
        sourceType,
        datasetId,
        { loadMethod, source }
      );
      const publication = manager.commitDatasetSelection(stage);
      manager.publishDatasetSelection(publication);
      manager.finalizeDatasetSelection(publication);
      activatedMetadata.push(stage.metadata);
      await changeEnds;
      return true;
    };
    const failedCatalogOutcome = async () => Object.freeze({
      error: rejectedCatalogError,
      status: 'failed',
    });

    const datasetIntents = createTestDatasetIntents(activateDataset);

    initDatasetConnections({
      datasetIntents,
      clearDataset: async () => true,
      dataSourceManager: manager,
      dom: {
        select,
        ...createOpenMenuDom({ fileInput, folderInput }),
      },
      noneDatasetValue: '__none__',
      openSession: async () => {},
      populateDatasetDropdown: failedCatalogOutcome,
    });

    const choose = async (input, files) => {
      input.files = files;
      input.listeners.get('change')();
      await settle();
    };
    await choose(fileInput, [{ name: 'working.h5ad' }]);
    await choose(fileInput, [{ name: 'working.zarr.zip' }]);
    await choose(folderInput, [
      { name: '.zgroup', webkitRelativePath: 'working.zarr/.zgroup' },
      { name: '.zmetadata', webkitRelativePath: 'working.zarr/.zmetadata' },
    ]);

    assert.equal(fileInput.value, '');
    assert.equal(folderInput.value, '');
    assert.deepEqual(
      activatedMetadata,
      [localMetadata, zarrMetadata, folderMetadata]
    );
    assert.equal(localCandidates.length, 4);
    assert.equal(manager.getCurrentSourceType(), 'local-user');
    assert.equal(manager.getCurrentDatasetId(), 'local-user');
    // Each load is one opening (`data/opening-progress.js`), done once its
    // dataset is shown: the catalog that cannot be listed after it is the list's to say.
    assert.deepEqual(openingOutcomes.map(outcome => outcome.state), ['done', 'done', 'done']);

    // A file chosen while the one before is shown but its change has not ended is an
    // opening of its own: refused, it is said at once, and the end of the older says nothing more.
    let endChange;
    changeEnds = new Promise(resolve => { endChange = resolve; });
    await choose(fileInput, [{ name: 'working.h5ad' }]);
    const shownCandidate = localCandidates.at(-1);
    assert.equal(manager.getSource('local-user'), shownCandidate);
    assert.equal(openingOutcomes.length, 3, 'the older file is still opening');
    await choose(fileInput, [{ name: 'broken.h5ad' }]);
    assert.deepEqual(openingOutcomes.slice(3).map(outcome => outcome.state), ['dismissed', 'failed']);
    assert.match(getOpeningProgress().snapshot().message, /not an HDF5 file/);
    endChange();
    await settle();
    assert.equal(openingOutcomes.length, 5);
    assert.equal(getOpeningProgress().snapshot().state, 'failed');
    assert.equal(manager.getSource('local-user'), shownCandidate);
    assert.equal(shownCandidate.disconnectCalls, 0, 'the dataset on screen stays open');

    const remoteMetadata = identity(
      'served',
      'Server AnnData',
      5
    );
    const remoteCandidates = [];
    function createRemoteCandidate() {
      const candidate = {
        connected: false,
        disconnectCalls: 0,
        async connect({ url }) {
          assert.equal(url, 'http://127.0.0.1:8765');
          this.connected = true;
        },
        createConnectionCandidate: createRemoteCandidate,
        disconnect() {
          this.connected = false;
          this.disconnectCalls++;
        },
        getBaseUrl(datasetId) {
          assert.equal(datasetId, 'served');
          return 'anndata://served/';
        },
        getConnectionInfo() {
          return {
            status: this.connected ? 'connected' : 'disconnected',
            url: this.connected ? 'http://127.0.0.1:8765' : null,
          };
        },
        async getMetadata(datasetId) {
          assert.equal(datasetId, 'served');
          return remoteMetadata;
        },
        getType() {
          return 'remote';
        },
        async listDatasets() {
          assert.equal(this.connected, true);
          return [remoteMetadata];
        },
      };
      remoteCandidates.push(candidate);
      return candidate;
    }
    const remoteSource = createRemoteCandidate();
    manager.registerSource('remote', remoteSource);
    const remoteConnectBtn = createButton();
    const remoteDisconnectContainer = { hidden: true };
    initDatasetConnections({
      datasetIntents,
      clearDataset: async () => true,
      dataSourceManager: manager,
      dom: {
        dataAddressInput: createInput('127.0.0.1:8765'),
        dataAddressOpenBtn: remoteConnectBtn,
        remoteDisconnectBtn: createButton(),
        remoteDisconnectContainer,
        remoteConnectionTarget: { textContent: '', dataset: {} },
        select,
      },
      noneDatasetValue: '__none__',
      openSession: async () => {},
      populateDatasetDropdown: failedCatalogOutcome,
    });
    await remoteConnectBtn.listeners.get('click')();
    assert.equal(remoteConnectBtn.disabled, false);
    assert.equal(remoteDisconnectContainer.hidden, false);
    assert.equal(manager.getCurrentSourceType(), 'remote');
    assert.equal(manager.getCurrentDatasetId(), 'served');
    assert.equal(activatedMetadata.at(-1), remoteMetadata);
    assert.equal(remoteCandidates.length, 2);
    assert.deepEqual(openingOutcomes.slice(5).map(outcome => outcome.state), ['done']);
  }
);

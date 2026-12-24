import assert from 'node:assert/strict';
import test from 'node:test';

import { DATA_LOAD_METHODS } from '../assets/js/app/data-load-methods.js';
import { getNotificationCenter } from '../assets/js/app/notification-center.js';
import { recordOpenings } from './helpers/opening-events.mjs';
import { prepareUrlForDataSource } from '../assets/js/app/url-state.js';
import { describeOpeningFailure, describeUnlistedDatasets, initDatasetConnections, LINK_DATASET_UNREAD } from '../assets/js/app/ui/modules/dataset-connections.js';
import { createTestDatasetIntents } from './helpers/dataset-intents.mjs';
import { DataSourceError, hostFaultFailure } from '../assets/js/data/data-source.js';
import { cancellationKind, cancelled } from '../assets/js/utils/abort.js';
import { getOpeningProgress } from '../assets/js/data/opening-progress.js';
import { debug } from '../assets/js/utils/debug.js';
import { until } from './helpers/until.mjs';

function createButton() {
  const listeners = new Map();
  return {
    attributes: {},
    disabled: false,
    textContent: '',
    setAttribute(name, value) {
      this.attributes[name] = value;
    },
    addEventListener(type, listener) {
      listeners.set(type, listener);
    },
    // A disabled control takes no press, as in a page.
    async activate() {
      if (this.disabled) return undefined;
      return listeners.get('click')?.();
    },
  };
}

function createInput(value = '') {
  const listeners = new Map();
  return {
    clickCalls: 0,
    disabled: false,
    files: [],
    value,
    addEventListener(type, listener) {
      listeners.set(type, listener);
    },
    click() {
      this.clickCalls++;
    },
    async selectFiles(files) {
      this.files = files;
      return listeners.get('change')?.({ target: this });
    },
  };
}

function createConnectionLine() {
  return { hidden: true };
}

function createConnectionTarget() {
  return { textContent: '', dataset: {} };
}

/** The Session panel's address bar, holding `value`. */
function createAddressBar(value) {
  return {
    dataAddressInput: createInput(value),
    dataAddressOpenBtn: createButton(),
  };
}

const REMOTE_ADDRESS = 'http://localhost:8765';
const LINK_ADDRESS = 'owner/repo/exports';

function createSelect() {
  return {
    disabled: false,
    focusCalls: 0,
    value: '__none__',
    focus() {
      this.focusCalls++;
    },
  };
}

function installBrowser(t) {
  const originals = {
    document: globalThis.document,
    history: globalThis.history,
    window: globalThis.window,
  };
  let href =
    'https://viewer.test/?dataset=prior&annotations=team%2Flabels#view';
  const historyCalls = [];
  const location = {};
  Object.defineProperties(location, {
    href: {
      get() {
        return href;
      },
    },
    search: {
      get() {
        return new URL(href).search;
      },
    },
  });
  const history = {
    replaceState(_state, _title, nextHref) {
      href = String(nextHref);
      historyCalls.push(href);
    },
  };
  globalThis.document = { addEventListener() {} };
  globalThis.history = history;
  globalThis.window = {
    addEventListener() {},
    history,
    location,
  };
  t.after(() => {
    for (const [key, value] of Object.entries(originals)) {
      if (value === undefined) delete globalThis[key];
      else globalThis[key] = value;
    }
  });
  return {
    historyCalls,
    get href() {
      return href;
    },
  };
}

function captureNotifications(t) {
  const notifications = getNotificationCenter();
  const originals = {
    complete: notifications.complete,
    dismiss: notifications.dismiss,
    error: notifications.error,
    fail: notifications.fail,
    info: notifications.info,
    loading: notifications.loading,
    success: notifications.success,
  };
  const events = [];
  let nextId = 0;
  notifications.loading = message => {
    const id = `connection-${++nextId}`;
    events.push({ id, kind: 'loading', message });
    return id;
  };
  notifications.complete = (id, message) => {
    events.push({ id, kind: 'complete', message });
  };
  notifications.dismiss = id => {
    events.push({ id, kind: 'dismiss' });
  };
  notifications.error = (message, options = {}) => {
    const id = options.id ?? `connection-${++nextId}`;
    events.push({ id, kind: 'error', message, details: options.details ?? '' });
    return id;
  };
  notifications.fail = (id, message) => {
    events.push({ id, kind: 'fail', message });
  };
  notifications.info = message => {
    events.push({ kind: 'info', message });
  };
  notifications.success = message => {
    events.push({ kind: 'success', message });
  };
  // A connection or a file is shown by the opening progress.
  recordOpenings(t, events);
  t.after(() => Object.assign(notifications, originals));
  return events;
}

function dataset(index) {
  return {
    id: `dataset-${index}`,
    name: `Dataset ${index}`,
    description: '',
    stats: {
      n_cells: index,
      n_genes: 0,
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

function createConnectionSource(type, datasets, connectionValue, unlisted = []) {
  const candidate = {
    connected: false,
    disconnectCalls: 0,
    async connect(value) {
      if (type === 'remote') {
        assert.deepEqual(value, { url: connectionValue });
        this.connected = true;
        return { version: '0.9.1' };
      }
      assert.equal(value, connectionValue);
      this.connected = true;
      return {
        repoInfo: {
          owner: 'owner',
          repo: 'repo',
          branch: 'main',
          path: 'exports',
        },
        datasets,
      };
    },
    createConnectionCandidate() {
      throw new Error('A connection candidate cannot create another candidate.');
    },
    disconnect() {
      this.connected = false;
      this.disconnectCalls++;
    },
    getConnectionInfo() {
      return type === 'remote'
        ? {
            status: this.connected ? 'connected' : 'disconnected',
            url: this.connected ? connectionValue : null,
          }
        : {
            connected: this.connected,
            inputPath: this.connected ? connectionValue : null,
          };
    },
    // The link field holds the link as it is read (`getAddressLocator`).
    getAddressLocator() {
      return this.getConnectionInfo().inputPath;
    },
    getType() {
      return type;
    },
    isConnected() {
      return this.connected;
    },
    async listDatasets() {
      assert.equal(this.connected, true);
      return datasets;
    },
    unlistedDatasets: () => unlisted,
  };
  const registered = {
    disconnectCalls: 0,
    connect: candidate.connect.bind(candidate),
    createConnectionCandidate() {
      return candidate;
    },
    disconnect() {
      this.disconnectCalls++;
    },
    getConnectionInfo() {
      return type === 'remote'
        ? { status: 'disconnected', url: null }
        : { connected: false, inputPath: null };
    },
    // The link field holds the link as it is read (`getAddressLocator`).
    getAddressLocator() {
      return this.getConnectionInfo().inputPath;
    },
    getType() {
      return type;
    },
    isConnected() {
      return false;
    },
    listDatasets: candidate.listDatasets.bind(candidate),
  };
  return { candidate, registered };
}

function createDeferred() {
  let reject;
  let resolve;
  const promise = new Promise((resolvePromise, rejectPromise) => {
    reject = rejectPromise;
    resolve = resolvePromise;
  });
  return { promise, reject, resolve };
}

/**
 * A connection whose recovery could not finish is not opened again: the
 * address bar's Open says to reload instead of starting a connection.
 */
async function assertReopenRefused(harness) {
  const created = harness.factory.creationCount;
  harness.dom.dataAddressInput.value = harness.type === 'remote'
    ? 'http://localhost:9999'
    : 'owner/repo/other';
  await harness.connectButton.activate();
  assert.equal(harness.factory.creationCount, created);
  assert.match(
    harness.notifications.at(-1).message,
    /cannot be opened again until the page is reloaded/
  );
}

function createLifecycleSourceFactory(
  type,
  datasets,
  connectionValue,
  {
    candidateBehaviors = [],
    candidateFactoryError = null,
    priorDisconnectError = null,
  } = {}
) {
  const candidates = [];
  let creationCount = 0;

  function createCandidate() {
    const behavior = candidateBehaviors[creationCount] ?? {};
    creationCount++;
    // One opened at another address than the harness's, holding other datasets.
    const address = behavior.address ?? connectionValue;
    const held = behavior.datasets ?? datasets;
    const candidate = {
      connected: false,
      disconnectCalls: 0,
      async connect(value) {
        if (type === 'remote') {
          assert.deepEqual(value, { url: address });
        } else {
          assert.equal(value, address);
        }
        if (behavior.connectError) throw behavior.connectError;
        if (behavior.silent) await new Promise((_, reject) => { this.endConnect = () => reject(cancelled('closed', 'the connection was closed')); });
        this.connected = true;
        return type === 'remote'
          ? { version: '0.9.1' }
          : {
              repoInfo: {
                owner: 'owner',
                repo: 'repo',
                branch: 'main',
                path: 'exports',
              },
              datasets: held,
              defaultDatasetId: behavior.defaultDatasetId ?? null,
            };
      },
      unlistedDatasets: () => behavior.unlisted ?? [],
      // A catalog's dataset, read from its file: one that cannot be read may be listed by its entry (`unread`) or not (`unlisted`).
      async getMetadata(datasetId) {
        const failed = [...behavior.unlisted ?? [], ...behavior.unread ?? []].find(each => each.id === datasetId);
        if (failed !== undefined) throw failed.error;
        return held.find(each => each.id === datasetId);
      },
      createConnectionCandidate() {
        return createCandidate();
      },
      disconnect() {
        this.disconnectCalls++;
        if (behavior.disconnectError) throw behavior.disconnectError;
        this.connected = false;
        this.endConnect?.();
      },
      getConnectionInfo() {
        return type === 'remote'
          ? {
              status: this.connected ? 'connected' : 'disconnected',
              url: this.connected ? address : null,
            }
          : {
              connected: this.connected,
              inputPath: this.connected ? address : null,
            };
      },
      // The link field holds the link as it is read (`getAddressLocator`).
      getAddressLocator() {
        return this.getConnectionInfo().inputPath;
      },
      getType() {
        return type;
      },
      isConnected() {
        return this.connected;
      },
      async listDatasets() {
        if (behavior.listError) throw behavior.listError;
        if (behavior.listPromise) return behavior.listPromise;
        return held;
      },
    };
    candidates.push(candidate);
    return candidate;
  }

  const registered = {
    connected: false,
    createCandidateCalls: 0,
    disconnectCalls: 0,
    async connect() {
      throw new Error('Registered source cannot be connected in place.');
    },
    createConnectionCandidate() {
      this.createCandidateCalls++;
      if (candidateFactoryError !== null) {
        throw candidateFactoryError;
      }
      return createCandidate();
    },
    disconnect() {
      this.disconnectCalls++;
      if (priorDisconnectError) throw priorDisconnectError;
      this.connected = false;
    },
    getConnectionInfo() {
      return type === 'remote'
        ? { status: 'disconnected', url: null }
        : { connected: false, inputPath: null };
    },
    // The link field holds the link as it is read (`getAddressLocator`).
    getAddressLocator() {
      return this.getConnectionInfo().inputPath;
    },
    getType() {
      return type;
    },
    isConnected() {
      return false;
    },
    async listDatasets() {
      throw new Error('Disconnected source has no dataset inventory.');
    },
  };

  return {
    candidates,
    get creationCount() {
      return creationCount;
    },
    registered,
  };
}

function makeLifecycleHarness(
  t,
  type,
  count,
  {
    activationBehavior = null,
    activationMakesActive = false,
    activeSourceType = 'local-demo',
    candidateBehaviors = [],
    candidateFactoryError = null,
    clearResult = true,
    otherType = null,
    populateResults = [],
    priorDisconnectError = null,
  } = {}
) {
  installBrowser(t);
  const notifications = captureNotifications(t);
  const datasets = Array.from({ length: count }, (_, index) =>
    dataset(index + 1)
  );
  const connectionValue = type === 'remote' ? REMOTE_ADDRESS : LINK_ADDRESS;
  const factory = createLifecycleSourceFactory(
    type,
    datasets,
    connectionValue,
    {
      candidateBehaviors,
      candidateFactoryError,
      priorDisconnectError,
    }
  );
  // The connection of the other kind, wired beside it when `otherType` is
  // given: the address bar opens either.
  const otherFactory = otherType === null
    ? null
    : createLifecycleSourceFactory(
        otherType,
        datasets,
        otherType === 'remote' ? REMOTE_ADDRESS : LINK_ADDRESS
      );
  const sources = new Map([[type, factory.registered]]);
  if (otherFactory !== null) sources.set(otherType, otherFactory.registered);
  let currentSourceType = activeSourceType;
  const registrations = [];
  const unregistrations = [];
  const followers = new Set();
  /** The dataset shown comes from `value` now, as the manager tells its listeners. */
  const showDatasetOf = value => {
    currentSourceType = value;
    for (const follow of followers) follow();
  };
  const manager = {
    getCurrentSourceType() {
      return currentSourceType;
    },
    onDatasetChange: follow => followers.add(follow),
    offDatasetChange: follow => followers.delete(follow),
    getSource(sourceType) {
      return sources.get(sourceType) ?? null;
    },
    registerSource(sourceType, source) {
      if (
        currentSourceType === sourceType &&
        sources.get(sourceType) !== source
      ) {
        throw Object.assign(new Error(
          `Cannot replace active data source "${sourceType}".`
        ), { code: 'source-replace-active' });
      }
      sources.set(sourceType, source);
      registrations.push({ source, sourceType });
    },
    unregisterSource(sourceType) {
      if (currentSourceType === sourceType) {
        throw new Error(
          `Cannot unregister active data source "${sourceType}".`
        );
      }
      sources.delete(sourceType);
      unregistrations.push(sourceType);
    },
  };
  const select = createSelect();
  const dom = { select, ...createAddressBar(connectionValue) };
  for (const wired of otherType === null ? [type] : [type, otherType]) {
    if (wired === 'remote') {
      Object.assign(dom, {
        remoteDisconnectBtn: createButton(),
        remoteDisconnectContainer: createConnectionLine(),
        remoteConnectionTarget: createConnectionTarget(),
      });
    } else {
      Object.assign(dom, {
        dataLinkDisconnectBtn: createButton(),
        dataLinkDisconnectContainer: createConnectionLine(),
        dataLinkConnectionTarget: createConnectionTarget(),
      });
    }
  }
  const activations = [];
  const clearCalls = [];
  const askedBefore = [];
  const populationCalls = [];

  const datasetIntents = createTestDatasetIntents(async (
      datasetId,
      sourceType,
      loadMethod,
      candidate
    ) => {
      activations.push({
        candidate,
        datasetId,
        loadMethod,
        sourceType,
      });
      if (activationBehavior !== null) {
        return activationBehavior({
          candidate,
          datasetId,
          loadMethod,
          manager,
          showDatasetOf,
          sourceType,
          sources,
        });
      }
      const priorSource = sources.get(sourceType);
      sources.set(sourceType, candidate);
      if (activationMakesActive) showDatasetOf(sourceType);
      if (priorSource !== candidate) priorSource.disconnect();
      return true;
    });
  const connectionControls = initDatasetConnections({
    datasetIntents,
    clearDataset: async ({ asked } = {}) => {
      clearCalls.push(currentSourceType);
      askedBefore.push(asked);
      const result = typeof clearResult === 'function'
        ? await clearResult()
        : clearResult;
      if (result === true) showDatasetOf(null);
      return result;
    },
    dataSourceManager: manager,
    dom,
    noneDatasetValue: '__none__',
    openSession: async () => {},
    populateDatasetDropdown: async () => {
      // A promise is a listing that has not answered yet.
      const nextResult = populateResults.length > 0
        ? populateResults.shift()
        : true;
      populationCalls.push(nextResult);
      await nextResult;
      if (nextResult instanceof Error) {
        return Object.freeze({
          error: nextResult,
          status: 'failed',
        });
      }
      if (nextResult === false) {
        return Object.freeze({ status: 'superseded' });
      }
      // The dataset list offers a connected catalog of several datasets, else the samples.
      const catalogs = count > 1 ? [...sources].filter(([, source]) => source.isConnected()).map(([type]) => type) : [];
      connectionControls.followPicker(catalogs.length > 0 ? catalogs : ['local-demo']);
      select.disabled = false;
      return Object.freeze({ status: 'ready' });
    },
  });

  return {
    activations,
    askedBefore,
    clearCalls,
    connectButton: dom.dataAddressOpenBtn,
    connectionLine:
      type === 'remote'
        ? dom.remoteDisconnectContainer
        : dom.dataLinkDisconnectContainer,
    datasetIntents,
    disconnectButton:
      type === 'remote'
        ? dom.remoteDisconnectBtn
        : dom.dataLinkDisconnectBtn,
    connectionControls,
    dom,
    factory,
    manager,
    notifications,
    otherFactory,
    populationCalls,
    registrations,
    select,
    showDatasetOf,
    sources,
    type,
    unregistrations,
  };
}

function makeHarness(t, type, count, unlisted = []) {
  const browser = installBrowser(t);
  const notifications = captureNotifications(t);
  const datasets = Array.from({ length: count }, (_, index) =>
    dataset(index + 1)
  );
  const remoteValue = REMOTE_ADDRESS;
  const githubValue = LINK_ADDRESS;
  const remote = createConnectionSource('remote', datasets, remoteValue);
  const github = createConnectionSource(
    'link',
    datasets,
    githubValue,
    unlisted
  );
  const sources = new Map([
    ['remote', remote.registered],
    ['link', github.registered],
  ]);
  const registrations = [];
  const switchCalls = [];
  let currentSourceType = 'local-demo';
  const manager = {
    getCurrentSourceType() {
      return currentSourceType;
    },
    onDatasetChange() {},
    offDatasetChange() {},
    getSource(sourceType) {
      return sources.get(sourceType) ?? null;
    },
    registerSource(sourceType, source) {
      sources.set(sourceType, source);
      registrations.push({ source, sourceType });
    },
    unregisterSource(sourceType) {
      sources.delete(sourceType);
    },
    async switchToDataset(...args) {
      switchCalls.push(args);
    },
  };

  const select = createSelect();
  const dom = {
    select,
    ...createAddressBar(type === 'remote' ? remoteValue : githubValue),
    remoteDisconnectBtn: createButton(),
    remoteDisconnectContainer: createConnectionLine(),
    remoteConnectionTarget: createConnectionTarget(),
    dataLinkDisconnectBtn: createButton(),
    dataLinkDisconnectContainer: createConnectionLine(),
    dataLinkConnectionTarget: createConnectionTarget(),
  };
  const activations = [];
  const populationCalls = [];
  const reloadCalls = [];
  const statuses = [];
  const infoUpdates = [];

  const connectionControls = initDatasetConnections({
    datasetIntents: createTestDatasetIntents(async (
      datasetId,
      sourceType,
      loadMethod,
      candidate
    ) => {
      activations.push({ datasetId, loadMethod, sourceType });
      const priorSource = manager.getSource(sourceType);
      manager.registerSource(sourceType, candidate);
      currentSourceType = sourceType;
      priorSource.disconnect();
      const connectionInfo = candidate.getConnectionInfo();
      if (sourceType === 'remote') {
        prepareUrlForDataSource('remote', {
          datasetId,
          serverUrl: connectionInfo.url,
        }).commit();
      } else {
        prepareUrlForDataSource('link', {
          datasetId,
          locator: connectionInfo.inputPath,
        }).commit();
      }
      return true;
    }),
    clearDataset: async () => true,
    dataSourceManager: manager,
    dom,
    noneDatasetValue: '__none__',
    openSession: async () => {},
    populateDatasetDropdown: async () => {
      populationCalls.push(type);
      connectionControls.followPicker(count > 1 ? [type] : ['local-demo']);
      select.disabled = false;
      return Object.freeze({ status: 'ready' });
    },
  });

  return {
    activations,
    browser,
    candidate: type === 'remote' ? remote.candidate : github.candidate,
    connectButton: dom.dataAddressOpenBtn,
    connectionLine:
      type === 'remote'
        ? dom.remoteDisconnectContainer
        : dom.dataLinkDisconnectContainer,
    datasets,
    dom,
    infoUpdates,
    manager,
    notifications,
    populationCalls,
    registeredSource:
      type === 'remote' ? remote.registered : github.registered,
    registrations,
    reloadCalls,
    select,
    statuses,
    switchCalls,
    type,
  };
}

test('manual Remote and GitHub connections own exact zero/one/many behavior', async t => {
  for (const type of ['remote', 'link']) {
    for (const count of [0, 1, 2]) {
      await t.test(`${type} with ${count} datasets`, async t => {
        const harness = makeHarness(t, type, count);
        const priorHref = harness.browser.href;
        await harness.connectButton.activate();

        // A connection's one dataset is shown; a catalog's are listed.
        assert.equal(harness.manager.getCurrentSourceType(), count === 1 ? type : 'local-demo');
        assert.deepEqual(harness.switchCalls, []);
        assert.deepEqual(harness.reloadCalls, []);
        assert.equal(harness.connectButton.disabled, false);

        const terminal = harness.notifications.filter(
          event => event.kind === 'complete' || event.kind === 'fail'
        );
        assert.equal(terminal.length, 1);

        if (count === 0) {
          assert.equal(harness.candidate.connected, false);
          assert.equal(harness.candidate.disconnectCalls, 1);
          assert.deepEqual(harness.registrations, []);
          assert.equal(
            harness.manager.getSource(type),
            harness.registeredSource
          );
          assert.equal(harness.registeredSource.disconnectCalls, 0);
          assert.equal(harness.populationCalls.length, 0);
          assert.equal(harness.connectionLine.hidden, true);
          assert.equal(harness.dom.dataAddressInput.disabled, false);
          assert.deepEqual(harness.activations, []);
          assert.equal(harness.browser.href, priorHref);
          assert.equal(harness.browser.historyCalls.length, 0);
          assert.equal(harness.select.focusCalls, 0);
          assert.equal(terminal[0].kind, 'fail');
          assert.match(terminal[0].message, /no datasets.*reconnect/i);
          return;
        }

        assert.equal(harness.candidate.connected, true);
        assert.deepEqual(
          harness.registrations.map(({ sourceType }) => sourceType),
          [type]
        );
        assert.equal(harness.populationCalls.length, 1);
        // One line under the bar names the connection, with Disconnect; the
        // bar itself stays free for the next address.
        assert.equal(harness.connectionLine.hidden, false);
        assert.equal(harness.dom.dataAddressInput.disabled, false);
        assert.equal(harness.manager.getSource(type), harness.candidate);
        assert.equal(harness.registeredSource.disconnectCalls, 1);

        if (count === 1) {
          assert.deepEqual(harness.activations, [{
            datasetId: 'dataset-1',
            loadMethod:
              type === 'remote'
                ? DATA_LOAD_METHODS.REMOTE_CONNECT
                : DATA_LOAD_METHODS.LINK_CONNECT,
            sourceType: type,
          }]);
          const url = new URL(harness.browser.href);
          assert.equal(url.searchParams.get('dataset'), 'dataset-1');
          assert.equal(
            url.searchParams.get(type === 'remote' ? 'remote' : 'data'),
            type === 'remote' ? REMOTE_ADDRESS : LINK_ADDRESS
          );
          assert.equal(url.searchParams.get('annotations'), 'team/labels');
          assert.equal(url.hash, '#view');
          assert.equal(harness.browser.historyCalls.length, 1);
          assert.equal(harness.select.focusCalls, 0);
          assert.equal(terminal[0].kind, 'complete');
          return;
        }

        assert.deepEqual(harness.activations, []);
        assert.equal(harness.browser.href, priorHref);
        assert.equal(harness.browser.historyCalls.length, 0);
        assert.equal(harness.select.disabled, false);
        assert.equal(harness.select.focusCalls, 1);
        assert.equal(terminal[0].kind, 'complete');
        assert.match(terminal[0].message, /choose.*dataset list/i);
      });
    }
  }
});

test('a linked catalog of several is offered as one, also while all but one of its files cannot be read', async t => {
  const harness = makeHarness(t, 'link', 1, [{ id: 'gone', name: 'gone', error: new Error('no such file') }]);
  await harness.connectButton.activate();
  assert.equal(harness.candidate.connected, true);
  assert.deepEqual(harness.activations, [], 'the one it could read is not taken for the only one');
  assert.equal(harness.populationCalls.length, 1);
  assert.equal(harness.select.focusCalls, 1);
});

test('a new address of the open connection\'s kind replaces it only once its dataset is ready', async t => {
  // The address bar opens what is typed: when a server (or a link) is the
  // open dataset's source, another one is connected beside it and its
  // dataset replaces the one on screen only when it is ready; nothing is
  // cleared first, so a failure or Cancel leaves the dataset on screen.
  for (const type of ['remote', 'link']) {
    await t.test(type, async t => {
      const harness = makeLifecycleHarness(t, type, 1, {
        activeSourceType: type,
      });
      await harness.connectButton.activate();

      assert.deepEqual(harness.clearCalls, []);
      assert.deepEqual(harness.unregistrations, []);
      assert.equal(harness.activations.length, 1);
      assert.equal(harness.activations[0].sourceType, type);
      assert.equal(harness.manager.getSource(type), harness.factory.candidates[0]);
      assert.equal(harness.connectButton.disabled, false);
      assert.deepEqual(
        harness.notifications.filter(event => event.kind === 'error'),
        []
      );
    });
  }

  await t.test('a failed replacement leaves the dataset on screen', async t => {
    const harness = makeLifecycleHarness(t, 'link', 1, {
      activeSourceType: 'link',
      candidateBehaviors: [{ connectError: new Error('connect rejected') }],
    });
    await harness.connectButton.activate();
    assert.deepEqual(harness.clearCalls, []);
    assert.deepEqual(harness.activations, []);
    assert.equal(harness.manager.getSource('link'), harness.factory.registered);
    assert.equal(harness.manager.getCurrentSourceType(), 'link');
  });
});

test('the open link\'s new version is a connection made anew, though its address is open, and shows the dataset that was open', async t => {
  const harness = makeLifecycleHarness(t, 'link', 3, { candidateBehaviors: [{}, { defaultDatasetId: 'dataset-1' }, { connectError: new Error('connect rejected') }] });
  await harness.connectButton.activate();
  const [first] = harness.factory.candidates;
  harness.showDatasetOf('link');
  const { connectionControls } = harness;
  // Opened again as a session does, the open connection is kept.
  assert.equal(await connectionControls.openConnection('link', LINK_ADDRESS), true);
  assert.equal(harness.factory.creationCount, 1);
  assert.equal(await connectionControls.openConnection('link', LINK_ADDRESS, { again: 'dataset-2' }), true);
  assert.deepEqual(harness.activations.map(each => each.datasetId), ['dataset-2']);
  assert.equal(harness.manager.getSource('link'), harness.factory.candidates[1]);
  assert.ok(first.disconnectCalls > 0 && harness.factory.candidates[1].connected);
  // The host does not give it: what is open stays.
  assert.equal(await connectionControls.openConnection('link', LINK_ADDRESS, { again: 'dataset-2' }), false);
  assert.equal(harness.manager.getSource('link'), harness.factory.candidates[1]);
});

test('a linked catalog that names no default opens none of its datasets by itself: it is listed for the person to choose', async t => {
  const harness = makeLifecycleHarness(t, 'link', 2, { activeSourceType: 'link', candidateBehaviors: [{}] });
  await harness.connectButton.activate();
  assert.deepEqual(harness.activations, []);
  assert.deepEqual(harness.clearCalls, ['link'], 'the dataset of the link it replaces goes with it');
  assert.equal(harness.manager.getSource('link'), harness.factory.candidates[0]);
  assert.equal(harness.populationCalls.length, 1);
  assert.deepEqual(harness.notifications.filter(event => event.kind === 'fail' || event.kind === 'error'), []);
});

test('a linked catalog opens the dataset asked for in place of its default, and its default where nothing is open', async t => {
  const candidateBehaviors = [{ defaultDatasetId: 'dataset-1' }];
  for (const activeSourceType of ['link', null]) {
    const harness = makeLifecycleHarness(t, 'link', 3, { activeSourceType, candidateBehaviors });
    assert.equal(await harness.connectionControls.openConnection('link', LINK_ADDRESS, { dataset: 'dataset-2' }), true);
    assert.deepEqual(harness.activations.map(each => each.datasetId), ['dataset-2']);
  }
  const absent = makeLifecycleHarness(t, 'link', 3, { activeSourceType: 'link', candidateBehaviors });
  assert.equal(await absent.connectionControls.openConnection('link', LINK_ADDRESS, { dataset: 'gone' }), true);
  assert.deepEqual(absent.activations, [], 'no other opens in its place');
  const empty = makeLifecycleHarness(t, 'link', 3, { activeSourceType: null, candidateBehaviors });
  await empty.connectButton.activate();
  assert.deepEqual(empty.activations.map(each => each.datasetId), ['dataset-1']);
});

test('a linked catalog whose default cannot be read opens nothing in its place: it is listed, and why is said as at startup', async t => {
  const error = new DataSourceError('gone.h5ad was not found', 'host-no-such-file', 'link', { explained: true });
  const behavior = { defaultDatasetId: 'gone', unlisted: [{ id: 'gone', name: 'gone', error }] };
  const connected = harness => {
    const [candidate] = harness.factory.candidates;
    assert.deepEqual(harness.activations, [], 'no dataset opens that nobody named');
    assert.equal(harness.manager.getSource('link'), candidate);
    assert.equal(candidate.connected, true);
    assert.equal(harness.populationCalls.length, 1, 'its readable datasets are listed');
  };
  const failures = harness => harness.notifications.filter(event => event.kind === 'fail').map(event => event.message);
  await t.test('over the dataset of the link before', async t => {
    const harness = makeLifecycleHarness(t, 'link', 2, { activeSourceType: 'link', candidateBehaviors: [behavior] });
    await harness.connectButton.activate();
    connected(harness);
    assert.deepEqual(harness.clearCalls, ['link'], 'the dataset of the link it replaces goes with it');
    assert.equal(harness.manager.getCurrentSourceType(), null);
    assert.deepEqual(failures(harness), [describeOpeningFailure(LINK_DATASET_UNREAD, error, { withoutLink: false }).summary]);
  });
  await t.test('over a dataset of the link before that was still loading: the one on screen stays', async t => {
    const harness = makeLifecycleHarness(t, 'link', 2, { candidateBehaviors: [behavior] });
    const picked = harness.datasetIntents.begin({ label: 'Loading…', value: 'dataset:link:picked' });
    await harness.connectButton.activate();
    connected(harness);
    assert.equal(picked.transaction.signal.aborted, true);
    assert.deepEqual(harness.clearCalls, []);
    assert.equal(harness.manager.getCurrentSourceType(), 'local-demo');
    assert.equal(failures(harness).length, 1);
  });
  await t.test('one its catalog lists by its entry alone, over the dataset of the link before', async t => {
    const listed = { defaultDatasetId: 'dataset-1', unread: [{ id: 'dataset-1', error }] };
    const harness = makeLifecycleHarness(t, 'link', 2, { activeSourceType: 'link', candidateBehaviors: [listed] });
    await harness.connectButton.activate();
    connected(harness);
    assert.equal(failures(harness).length, 1);
  });
  await t.test('opened by a session or an agent, which names its own dataset next: the failure is not said twice', async t => {
    const harness = makeLifecycleHarness(t, 'link', 2, { activeSourceType: 'link', candidateBehaviors: [behavior] });
    assert.equal(await harness.connectionControls.openConnection('link', LINK_ADDRESS), true);
    connected(harness);
    assert.deepEqual(failures(harness), []);
  });
  await t.test('a dataset that cannot be closed stays, with its connection', async t => {
    const harness = makeLifecycleHarness(t, 'link', 2, { activeSourceType: 'link', candidateBehaviors: [behavior], clearResult: false });
    await harness.connectButton.activate();
    assert.equal(harness.manager.getSource('link'), harness.factory.registered);
    assert.equal(harness.manager.getCurrentSourceType(), 'link');
    assert.equal(harness.factory.candidates[0].connected, false);
    assert.equal(failures(harness).length, 1);
  });
});

test('a typed address the source cannot read is refused before any connection starts', async t => {
  // A malformed GitHub path must not start a connection that fails inside the
  // source and comes back classified as unreadable data ("what is published
  // there is not in a format Cellucid can read. Re-export it with cellucid
  // prepare"), advice that cannot help someone who mistyped a path; nor may
  // empty input ask to "Enter one remote server". Both are refused with one
  // sentence about the input itself, and no candidate is created.
  const cases = [
    ['remote', '', /^Type an address first: /],
    ['remote', 'localhost:99999', /^99999 is not a port: a port is a number from 1 to 65535, as in localhost:8765\.$/],
    ['link', '   ', /^Type an address first: /],
    ['link', 'not a repo', /^Cellucid does not recognize "not a repo"\./],
  ];
  for (const [type, value, expected] of cases) {
    await t.test(`${type} ${JSON.stringify(value)}`, async t => {
      const harness = makeLifecycleHarness(t, type, 1);
      harness.dom.dataAddressInput.value = value;
      await harness.connectButton.activate();

      assert.equal(harness.factory.creationCount, 0);
      assert.deepEqual(harness.activations, []);
      assert.equal(harness.connectButton.disabled, false);
      assert.deepEqual(
        harness.notifications.map(event => event.kind),
        ['error'],
        'one refusal, no loading notification and no connection failure'
      );
      assert.match(harness.notifications[0].message, expected);
      assert.doesNotMatch(harness.notifications[0].message, /re-export/i);
    });
  }
});

test('failed connection candidates retire exactly once and preserve prior state', async t => {
  const failures = [
    ['connect', { connectError: new Error('connect rejected') }],
    ['inventory', { listError: new Error('inventory rejected') }],
    ['activation', null],
  ];
  for (const type of ['remote', 'link']) {
    for (const [stage, candidateBehavior] of failures) {
      await t.test(`${type} ${stage}`, async t => {
        const harness = makeLifecycleHarness(t, type, 1, {
          activationBehavior: stage === 'activation'
            ? async () => {
                throw new Error('activation rejected');
              }
            : null,
          candidateBehaviors:
            candidateBehavior === null ? [] : [candidateBehavior],
        });
        await harness.connectButton.activate();

        const candidate = harness.factory.candidates[0];
        assert.equal(candidate.disconnectCalls, 1);
        assert.equal(candidate.connected, false);
        assert.equal(
          harness.manager.getSource(type),
          harness.factory.registered
        );
        assert.equal(harness.factory.registered.disconnectCalls, 0);
        assert.deepEqual(harness.registrations, []);
        assert.deepEqual(harness.populationCalls, []);
        const terminal = harness.notifications.filter(
          event => event.kind === 'complete' || event.kind === 'fail'
        );
        assert.equal(terminal.length, 1);
        assert.equal(terminal[0].kind, 'fail');
        // The loader published no cause on these errors, so the notification
        // must say what happened without naming a cause it does not have, and
        // must still carry the raw text, under its Details, as the only
        // evidence there is.
        // A server is reached; a link is opened.
        assert.match(
          terminal[0].message,
          type === 'remote' ? /could not be reached/i : /could not be opened/i
        );
        assert.doesNotMatch(terminal[0].message, /the server|the connection may/i);
        assert.doesNotMatch(terminal[0].message, /Details:|rejected/);
        assert.match(terminal[0].details, /rejected/);
      });
    }
  }

  await t.test('multi-dataset catalog publication failure', async t => {
    const harness = makeLifecycleHarness(t, 'remote', 2, {
      populateResults: [new Error('catalog rejected'), true],
    });
    await harness.connectButton.activate();

    const candidate = harness.factory.candidates[0];
    assert.equal(candidate.disconnectCalls, 1);
    assert.equal(candidate.connected, false);
    assert.equal(
      harness.manager.getSource('remote'),
      harness.factory.registered
    );
    assert.equal(harness.factory.registered.disconnectCalls, 0);
    assert.equal(harness.populationCalls.length, 2);
    const terminal = harness.notifications.filter(
      event => event.kind === 'complete' || event.kind === 'fail'
    );
    assert.equal(terminal.length, 1);
    assert.equal(terminal[0].kind, 'fail');
    assert.match(terminal[0].message, /could not be reached/i);
    assert.match(terminal[0].details, /catalog rejected/i);
  });

  await t.test('candidate factory failure is terminal and contained', async t => {
    const harness = makeLifecycleHarness(t, 'remote', 1, {
      candidateFactoryError: new Error('candidate factory rejected'),
    });
    await harness.connectButton.activate();

    assert.equal(harness.factory.registered.createCandidateCalls, 1);
    assert.deepEqual(harness.factory.candidates, []);
    assert.equal(
      harness.manager.getSource('remote'),
      harness.factory.registered
    );
    const terminal = harness.notifications.filter(
      event => event.kind === 'complete' || event.kind === 'fail'
    );
    assert.equal(terminal.length, 1);
    assert.equal(terminal[0].kind, 'fail');
    assert.match(terminal[0].details, /candidate factory rejected/i);
    assert.equal(harness.connectButton.disabled, false);
  });

  for (const count of [0, 1]) {
    await t.test(
      `candidate cleanup failure is attempted once (${count} datasets)`,
      async t => {
        const harness = makeLifecycleHarness(t, 'remote', count, {
          activationBehavior: count === 1
            ? async () => {
                throw new Error('activation rejected');
              }
            : null,
          candidateBehaviors: [{
            disconnectError: new Error('candidate cleanup rejected'),
          }],
        });
        await harness.connectButton.activate();

        const candidate = harness.factory.candidates[0];
        assert.equal(candidate.disconnectCalls, 1);
        assert.equal(
          harness.manager.getSource('remote'),
          harness.factory.registered
        );
        const terminal = harness.notifications.filter(
          event => event.kind === 'complete' || event.kind === 'fail'
        );
        assert.equal(terminal.length, 1);
        assert.equal(terminal[0].kind, 'fail');
        assert.match(terminal[0].details, /cleanup.*failed|cleanup rejected/i);
      }
    );
  }
});

test('multi-dataset cleanup failure retains the published candidate', async t => {
  for (const type of ['remote', 'link']) {
    await t.test(type, async t => {
      const cleanupError = new Error('prior transport release failed');
      const harness = makeLifecycleHarness(t, type, 2, {
        priorDisconnectError: cleanupError,
      });
      await harness.connectButton.activate();

      const candidate = harness.factory.candidates[0];
      assert.equal(candidate.connected, true);
      assert.equal(candidate.disconnectCalls, 0);
      assert.equal(harness.manager.getSource(type), candidate);
      assert.equal(harness.factory.registered.disconnectCalls, 1);
      assert.equal(harness.populationCalls.length, 1);
      assert.equal(harness.select.focusCalls, 1);
      const terminal = harness.notifications.filter(
        event => event.kind === 'complete' || event.kind === 'fail'
      );
      assert.equal(terminal.length, 1);
      assert.equal(terminal[0].kind, 'fail');
      assert.match(
        terminal[0].message,
        /connected.*earlier connection could not be released/i
      );
    });
  }
});

test('connected sources disconnect through exact active and non-active paths', async t => {
  for (const type of ['remote', 'link']) {
    for (const active of [false, true]) {
      await t.test(`${type} ${active ? 'active' : 'non-active'}`, async t => {
        const harness = makeLifecycleHarness(
          t,
          type,
          active ? 1 : 2,
          { activationMakesActive: active }
        );
        await harness.connectButton.activate();
        const connected = harness.factory.candidates[0];
        assert.equal(harness.manager.getSource(type), connected);

        await harness.disconnectButton.activate();

        assert.equal(connected.disconnectCalls, 1);
        assert.equal(connected.connected, false);
        assert.notEqual(harness.manager.getSource(type), connected);
        assert.equal(harness.manager.getSource(type).connected, false);
        assert.deepEqual(
          harness.clearCalls,
          active ? [type] : []
        );
        assert.deepEqual(harness.unregistrations, [type]);
        assert.equal(harness.populationCalls.length, 2);
        assert.equal(
          harness.notifications.some(
            event =>
              event.kind === 'success' &&
              /disconnected/i.test(event.message)
          ),
          true
        );
      });
    }
  }

  await t.test('active clear failure preserves the connection', async t => {
    const harness = makeLifecycleHarness(t, 'remote', 1, {
      activationMakesActive: true,
      clearResult: false,
    });
    await harness.connectButton.activate();
    const connected = harness.factory.candidates[0];
    await harness.disconnectButton.activate();

    assert.equal(connected.disconnectCalls, 0);
    assert.equal(connected.connected, true);
    assert.equal(harness.manager.getSource('remote'), connected);
    assert.deepEqual(harness.clearCalls, ['remote']);
    assert.deepEqual(harness.unregistrations, []);
    assert.equal(
      harness.notifications.some(
        event =>
          event.kind === 'error' &&
          /remains connected.*could not be cleared/i.test(event.message)
      ),
      true
    );
  });
});

test('superseded one-dataset connections cannot revoke the newer candidate', async t => {
  for (const type of ['remote', 'link']) {
    await t.test(type, async t => {
      const firstActivation = createDeferred();
      let activationCount = 0;
      const harness = makeLifecycleHarness(t, type, 1, {
        activationBehavior: async ({
          candidate,
          sourceType,
          sources,
        }) => {
          activationCount++;
          if (activationCount === 1) return firstActivation.promise;
          const prior = sources.get(sourceType);
          sources.set(sourceType, candidate);
          prior.disconnect();
          return true;
        },
      });

      const firstConnect = harness.connectButton.activate();
      await until(
        () => harness.activations.length === 1,
        'first activation'
      );
      const secondConnect = harness.connectButton.activate();
      await secondConnect;
      const newer = harness.factory.candidates[1];
      assert.equal(harness.manager.getSource(type), newer);

      firstActivation.reject(
        cancelled('superseded', 'newer connection won')
      );
      await firstConnect;

      const older = harness.factory.candidates[0];
      assert.equal(older.disconnectCalls, 1);
      assert.equal(newer.disconnectCalls, 0);
      assert.equal(newer.connected, true);
      assert.equal(harness.manager.getSource(type), newer);
      assert.equal(harness.factory.registered.disconnectCalls, 1);
      // One opening on screen: the newer connection joined it, and the
      // older one only let go of it, so it ends once, opened.
      assert.equal(
        harness.notifications.filter(event => event.kind === 'dismiss')
          .length,
        0
      );
      assert.equal(
        harness.notifications.filter(event => event.kind === 'complete')
          .length,
        1
      );
      assert.equal(
        harness.notifications.filter(event => event.kind === 'fail')
          .length,
        0
      );
    });
  }
});

test('an address of the other kind opened while a connection opens replaces it', async t => {
  // Typed while a server (or a link) is still answering, the newer address
  // opens; the older connection, answering after it, opens nothing and
  // takes no source, and the one opening on screen ends once, opened.
  for (const [type, otherType] of [['remote', 'link'], ['link', 'remote']]) {
    await t.test(`${type}, then ${otherType}`, async t => {
      const olderInventory = createDeferred();
      const harness = makeLifecycleHarness(t, type, 1, {
        candidateBehaviors: [{ listPromise: olderInventory.promise }],
        otherType,
      });

      const olderOpen = harness.connectButton.activate();
      await until(
        () => harness.factory.candidates[0]?.connected === true,
        'older connected candidate'
      );
      harness.dom.dataAddressInput.value =
        otherType === 'remote' ? REMOTE_ADDRESS : LINK_ADDRESS;
      await harness.connectButton.activate();
      const newer = harness.otherFactory.candidates[0];
      assert.equal(newer?.connected, true, 'the newer address is connected');
      assert.deepEqual(
        harness.activations.map(entry => entry.sourceType),
        [otherType]
      );
      assert.equal(harness.manager.getSource(otherType), newer);

      olderInventory.resolve([dataset(1)]);
      await olderOpen;
      const older = harness.factory.candidates[0];
      assert.deepEqual(
        harness.activations.map(entry => entry.sourceType),
        [otherType]
      );
      assert.equal(harness.manager.getSource(type), harness.factory.registered);
      assert.equal(older.disconnectCalls, 1);
      assert.equal(harness.manager.getSource(otherType), newer);
      assert.deepEqual(
        harness.notifications
          .filter(event => event.kind !== 'loading')
          .map(event => event.kind),
        ['complete']
      );
    });
  }
});

test('an older multi-dataset inventory cannot publish after a newer connection', async t => {
  for (const type of ['remote', 'link']) {
    await t.test(type, async t => {
      const firstInventory = createDeferred();
      const harness = makeLifecycleHarness(t, type, 2, {
        candidateBehaviors: [
          { listPromise: firstInventory.promise },
          {},
        ],
      });

      const firstConnect = harness.connectButton.activate();
      await until(
        () => harness.factory.candidates[0]?.connected === true,
        'older connected candidate'
      );
      const secondConnect = harness.connectButton.activate();
      await secondConnect;
      const newer = harness.factory.candidates[1];
      assert.equal(harness.manager.getSource(type), newer);

      firstInventory.resolve([
        dataset(1),
        dataset(2),
      ]);
      await firstConnect;
      const older = harness.factory.candidates[0];

      assert.equal(older.disconnectCalls, 1);
      assert.equal(newer.disconnectCalls, 0);
      assert.equal(harness.manager.getSource(type), newer);
      assert.equal(harness.select.focusCalls, 1);
      // One opening on screen: the newer connection joined it, and the
      // older one only let go of it, so it ends once, opened.
      assert.equal(
        harness.notifications.filter(event => event.kind === 'dismiss')
          .length,
        0
      );
      assert.equal(
        harness.notifications.filter(event => event.kind === 'complete')
          .length,
        1
      );
    });
  }
});

/** Another address of `type` than the harness's own. */
const otherAddressOf = type => (type === 'remote' ? 'http://localhost:9000' : 'owner/repo/other');

/** Type `address` into the bar and open it. */
function openTyped(harness, address) {
  harness.dom.dataAddressInput.value = address;
  return harness.connectButton.activate();
}

test('a connection keeps its line while its dataset is shown or its catalog is listed, and its Disconnect brings the samples back', async t => {
  for (const type of ['remote', 'link']) {
    for (const count of [1, 2]) {
      await t.test(`${type} of ${count === 1 ? 'one dataset' : 'several datasets'}`, async t => {
        const harness = makeLifecycleHarness(t, type, count, { activationMakesActive: true });
        const line = harness.connectionLine;
        await harness.connectButton.activate();
        assert.equal(line.hidden, false, 'just opened');
        // The line shows the address short; the whole of it is what a reader hears of Disconnect.
        assert.equal(harness.disconnectButton.attributes['aria-description'], type === 'remote' ? 'http://localhost:8765' : 'owner/repo/exports');
        // A catalog of several opens none of them over a sample: its ending says they are listed.
        assert.equal(harness.activations.length, count === 1 ? 1 : 0);
        assert.equal(harness.notifications.find(({ kind }) => kind === 'complete').listed, count === 1 ? undefined : 2);
        // One dataset of it shown, then a file of this computer, then None.
        harness.showDatasetOf(type);
        assert.equal(line.hidden, false, 'its dataset shown');
        for (const shown of ['local-user', null]) {
          harness.showDatasetOf(shown);
          assert.equal(line.hidden, count === 1, `${shown ?? 'no dataset'} shown in its place`);
        }
        if (count === 1) {
          // Gone from the page, it comes back with its dataset: its address opened again shows it.
          await harness.connectButton.activate();
          assert.equal(harness.activations.length, 2);
          assert.equal(line.hidden, false);
          return;
        }
        // The dataset list offers only the catalog: its Disconnect is the way back to the samples.
        assert.equal(harness.disconnectButton.disabled, false);
        // One of its datasets still opening stops with it, as its Cancel does.
        const picked = harness.datasetIntents.begin({ label: 'Loading…', value: `dataset:${type}:dataset-2` });
        await harness.disconnectButton.activate();
        assert.equal(cancellationKind(picked.transaction.signal.reason), 'user');
        assert.equal(line.hidden, true);
        assert.equal(harness.factory.candidates[0].connected, false);
        assert.equal(harness.populationCalls.length, 2);
      });
    }
  }
});

test('an address opened while a connection disconnects leaves Disconnect on', async t => {
  for (const type of ['remote', 'link']) {
    await t.test(type, async t => {
      const clearing = createDeferred();
      const harness = makeLifecycleHarness(t, type, 1, {
        activationMakesActive: true,
        candidateBehaviors: [{}, { address: otherAddressOf(type) }],
        clearResult: () => clearing.promise,
      });
      await harness.connectButton.activate();
      const disconnecting = harness.disconnectButton.activate();
      const opening = openTyped(harness, otherAddressOf(type));
      clearing.resolve(true);
      await Promise.all([disconnecting, opening]);
      assert.equal(harness.manager.getSource(type), harness.factory.candidates[1]);
      assert.equal(harness.connectionLine.hidden, false);
      assert.equal(harness.disconnectButton.disabled, false);
    });
  }
});

test('a web address the text cannot settle opens as the link it is once no server answers there, unless a newer one is typed meanwhile', async t => {
  // Asked first whether it is a Cellucid server: this host answers when told to, that it is none.
  const address = 'https://example.org/atlas/';
  const answers = [];
  t.mock.method(globalThis, 'fetch', (url, { signal }) => new Promise((resolve, reject) => {
    signal.addEventListener('abort', () => reject(signal.reason), { once: true });
    answers.push(() => resolve(new Response('Not Found', { status: 404 })));
  }));
  for (const newer of [false, true]) {
    await t.test(newer ? 'a newer one typed' : 'none typed', async t => {
      answers.length = 0;
      const harness = makeLifecycleHarness(t, 'link', 1, { candidateBehaviors: [{ address: newer ? LINK_ADDRESS : address }] });
      const opening = openTyped(harness, address);
      await until(() => answers.length === 1, 'the question whether it is a server');
      assert.equal(harness.factory.candidates.length, 0);
      if (newer) await openTyped(harness, LINK_ADDRESS);
      answers[0]();
      await opening;
      assert.equal(harness.factory.candidates.length, 1);
      assert.equal(harness.manager.getSource('link'), harness.factory.candidates[0]);
      assert.equal(harness.factory.candidates[0].getConnectionInfo().inputPath, newer ? LINK_ADDRESS : address);
    });
  }
});

test('Try again on an address whose host fails for now opens it over the dataset of the address before', async t => {
  for (const type of ['remote', 'link']) {
    await t.test(type, async t => {
      const address = otherAddressOf(type);
      const connectError = Object.assign(new Error('The host answered 503.'), { details: { status: 503, url: 'https://example.org/atlas/datasets.json' } });
      const harness = makeLifecycleHarness(t, type, 1, {
        activationMakesActive: true,
        candidateBehaviors: [{}, { address, connectError }, { address }],
      });
      await harness.connectButton.activate();
      await openTyped(harness, address);
      const [first, , again] = harness.factory.candidates;
      assert.equal(again, undefined);
      assert.equal(harness.manager.getSource(type), first);
      const { actions } = getOpeningProgress().snapshot();
      assert.equal(actions.length, 1);
      actions[0].run();
      await until(() => harness.manager.getSource(type) === harness.factory.candidates[2], 'the address tried again to be shown');
      assert.deepEqual(harness.notifications.filter(event => event.kind === 'error'), []);
    });
  }
});

test('a dataset is opened once it is shown: the dataset list may never answer, or fail, after it', async t => {
  for (const type of ['remote', 'link']) {
    for (const [how, listing] of [['never answers', new Promise(() => {})], ['fails', new Error('catalog rejected')]]) {
      await t.test(`${type}, a list that ${how}`, async t => {
        const harness = makeLifecycleHarness(t, type, 1, { activationMakesActive: true, populateResults: [listing] });
        const ended = () => harness.notifications.filter(event => event.kind !== 'loading').map(event => event.kind);
        void harness.connectButton.activate();
        await until(() => ended().length > 0, 'the opening to end');
        await Promise.resolve();
        assert.deepEqual(ended(), ['complete']);
        assert.deepEqual(harness.populationCalls, [listing]);
        assert.equal(harness.connectionLine.hidden, false);
      });
    }
  }
});

test('an address replaced by a newer one says nothing when its host fails it after that', async t => {
  const logged = t.mock.method(debug, 'error', () => {});
  for (const type of ['remote', 'link']) {
    await t.test(type, async t => {
      const slow = createDeferred();
      const harness = makeLifecycleHarness(t, type, 1, {
        activationMakesActive: true,
        candidateBehaviors: [{ listPromise: slow.promise }, { address: otherAddressOf(type) }],
      });
      const older = harness.connectButton.activate();
      await until(() => harness.factory.candidates[0]?.connected === true, 'the older address to connect');
      await openTyped(harness, otherAddressOf(type));
      slow.reject(new Error('No answer for 3 s.'));
      await older;
      assert.equal(harness.manager.getSource(type), harness.factory.candidates[1]);
      assert.equal(harness.factory.candidates[0].disconnectCalls, 1);
      assert.deepEqual(harness.notifications.filter(event => event.kind === 'fail' || event.kind === 'error'), []);
      assert.equal(logged.mock.callCount(), 0);
    });
  }
});

test('a newer opening ends the address still opening, in silence', async t => {
  const failures = harness => harness.notifications.filter(event => event.kind === 'fail' || event.kind === 'error');
  for (const type of ['remote', 'link']) {
    const own = type === 'remote' ? REMOTE_ADDRESS : LINK_ADDRESS;
    for (const shown of [true, false]) {
      await t.test(`${type}: the ${shown ? 'open' : 'connected'} address opened again`, async t => {
        const slow = createDeferred();
        const harness = makeLifecycleHarness(t, type, 1, {
          activationMakesActive: true,
          candidateBehaviors: [{}, { address: otherAddressOf(type), listPromise: slow.promise }],
        });
        await harness.connectButton.activate();
        const [first] = harness.factory.candidates;
        if (!shown) harness.showDatasetOf('local-demo');
        const older = openTyped(harness, otherAddressOf(type));
        await until(() => harness.factory.candidates[1]?.connected === true, 'the older address to connect');
        await openTyped(harness, own);
        slow.resolve([dataset(1)]);
        await older;
        assert.equal(harness.manager.getSource(type), first);
        assert.equal(harness.manager.getCurrentSourceType(), type);
        assert.ok(harness.activations.every(({ candidate }) => candidate === first));
        assert.equal(harness.factory.candidates[1].disconnectCalls, 1);
        assert.deepEqual(failures(harness), []);
      });
    }

    for (const count of [1, 2]) {
      await t.test(`${type} of ${count}: a choice of a file, a sample or a dataset of the catalog`, async t => {
        const slow = createDeferred();
        const harness = makeLifecycleHarness(t, type, count, { candidateBehaviors: [{ listPromise: slow.promise }] });
        const older = harness.connectButton.activate();
        await until(() => harness.factory.candidates[0]?.connected === true, 'the address to connect');
        const choice = harness.datasetIntents.begin({ label: 'Opening cells.h5ad…', value: null });
        slow.resolve(Array.from({ length: count }, (_, index) => dataset(index + 1)));
        await older;
        assert.equal(choice.transaction.signal.aborted, false, 'the choice goes on');
        assert.deepEqual(harness.activations, []);
        assert.equal(harness.manager.getSource(type), harness.factory.registered);
        assert.equal(harness.factory.candidates[0].disconnectCalls, 1);
        assert.deepEqual(
          harness.notifications.filter(event => event.kind !== 'loading').map(event => event.kind),
          ['dismiss']
        );
      });
    }

    await t.test(`${type}: a choice made while its host does not answer`, async t => {
      const harness = makeLifecycleHarness(t, type, 1, { candidateBehaviors: [{ silent: true }] });
      const older = harness.connectButton.activate();
      await until(() => harness.factory.candidates[0]?.endConnect !== undefined, 'the host to be asked');
      const choice = harness.datasetIntents.begin({ label: 'Opening cells.h5ad…', value: null });
      assert.equal(harness.factory.candidates[0].disconnectCalls, 1, 'the connection ends with the choice, not with its host');
      // Whoever waits for the address goes on.
      await older;
      assert.equal(harness.factory.candidates[0].disconnectCalls, 1);
      assert.equal(choice.transaction.signal.aborted, false, 'the choice goes on');
      assert.deepEqual(harness.activations, []);
      assert.equal(harness.manager.getSource(type), harness.factory.registered);
      assert.deepEqual(failures(harness), []);
    });

    await t.test(`${type}: a choice made while its dataset loads`, async t => {
      const loading = createDeferred();
      const harness = makeLifecycleHarness(t, type, 1, {
        // The dataset is published, then replaced by the choice before its opening has ended.
        activationBehavior: async ({ candidate, showDatasetOf, sourceType, sources }) => {
          sources.set(sourceType, candidate);
          showDatasetOf(sourceType);
          await loading.promise;
          throw cancelled('superseded', 'a newer choice');
        },
      });
      const older = harness.connectButton.activate();
      await until(() => harness.activations.length === 1, 'its dataset to load');
      harness.datasetIntents.begin({ label: 'Opening cells.h5ad…', value: null });
      harness.showDatasetOf('local-user');
      loading.resolve();
      await older;
      assert.equal(harness.connectionLine.hidden, true, 'no line for a dataset not on screen');
      assert.deepEqual(failures(harness), []);
      assert.equal(harness.populationCalls.length, 0);
    });
  }

  // Only a link holds a catalog: a server serves one dataset.
  await t.test('a catalog opened while a dataset of the one before loads shows its default', async t => {
    const harness = makeLifecycleHarness(t, 'link', 2, {
      activationMakesActive: true,
      candidateBehaviors: [{}, { address: otherAddressOf('link'), defaultDatasetId: 'dataset-1' }],
    });
    await harness.connectButton.activate();
    const picked = harness.datasetIntents.begin({ label: 'Loading Dataset 2…', value: 'dataset:link:dataset-2' });
    await openTyped(harness, otherAddressOf('link'));
    assert.equal(picked.transaction.signal.aborted, true);
    assert.deepEqual(harness.activations.map(({ candidate }) => candidate), [harness.factory.candidates[1]]);
    assert.equal(harness.manager.getSource('link'), harness.factory.candidates[1]);
    assert.deepEqual(failures(harness), []);
  });
});

test('disconnect failures are contained in a deterministic blocked state', async t => {
  await t.test('transport cleanup failure', async t => {
    const harness = makeLifecycleHarness(t, 'remote', 2, {
      candidateBehaviors: [{
        disconnectError: new Error('socket cleanup rejected'),
      }],
    });
    await harness.connectButton.activate();
    const connected = harness.factory.candidates[0];

    await harness.disconnectButton.activate();

    assert.equal(connected.disconnectCalls, 1);
    assert.equal(connected.connected, true);
    assert.equal(harness.manager.getSource('remote'), connected);
    assert.deepEqual(harness.unregistrations, []);
    assert.equal(harness.disconnectButton.disabled, true);
    await assertReopenRefused(harness);
    assert.equal(
      harness.notifications.some(
        event =>
          event.kind === 'error' &&
          /disconnect could not finish safely.*reload/i.test(event.message)
      ),
      true
    );
  });

});

test('the link is forgotten for whoever asked about its work already: its dataset closes with no other question, and nothing is said here', async t => {
  for (const [how, { active = true, closes = true }] of [['its dataset is shown', {}], ['another dataset is shown', { active: false }], ['its dataset does not close', { closes: false }]]) {
    await t.test(how, async t => {
      const harness = makeLifecycleHarness(t, 'link', 1, { activationMakesActive: active, clearResult: closes });
      await harness.connectButton.activate();
      const connected = harness.factory.candidates[0];
      const said = harness.notifications.length;

      assert.equal(await harness.connectionControls.forgetLink(), closes);
      assert.deepEqual(harness.askedBefore, active ? [true] : []);
      assert.equal(connected.disconnectCalls, closes ? 1 : 0);
      assert.equal(harness.manager.getSource('link').getConnectionInfo().connected, !closes);
      assert.equal(harness.notifications.length, said);

      // Its own button goes on asking, and saying how it ended.
      if (closes) return;
      await harness.disconnectButton.activate();
      assert.deepEqual(harness.askedBefore, [true, false]);
      assert.equal(harness.notifications.length, said + 1);
    });
  }
});

test('a Disconnect has ended once its connection is released, whatever the dataset list answers after it', async t => {
  for (const [how, listing] of [['never answers', new Promise(() => {})], ['fails', new Error('catalog refresh rejected')]]) {
    await t.test(`a list that ${how}`, async t => {
      const harness = makeLifecycleHarness(t, 'remote', 2, { populateResults: [true, listing] });
      const said = kind => harness.notifications.filter(event => event.kind === kind).length;
      await harness.connectButton.activate();
      const connected = harness.factory.candidates[0];

      void harness.disconnectButton.activate();
      await until(() => said('success') + said('error') > 0, 'the Disconnect to end');

      assert.deepEqual([said('success'), said('error')], [1, 0]);
      assert.equal(connected.disconnectCalls, 1);
      assert.equal(harness.manager.getSource('remote').connected, false);
      assert.deepEqual(harness.unregistrations, ['remote']);
      // An address opens again: nothing asks for a reload of the page.
      await harness.connectButton.activate();
      assert.equal(harness.manager.getSource('remote'), harness.factory.candidates.at(-1));
      assert.equal(harness.manager.getSource('remote').connected, true);
    });
  }
});

test('connection teardown disables DOM owners', async t => {
  const harness = makeLifecycleHarness(t, 'remote', 1);
  assert.equal(harness.factory.creationCount, 0);

  const firstDestroy = harness.connectionControls.destroy();
  assert.equal(harness.connectionControls.destroy(), firstDestroy);
  await firstDestroy;

  await harness.connectButton.activate();
  await harness.disconnectButton.activate();
  assert.equal(harness.factory.creationCount, 0);
  assert.deepEqual(harness.activations, []);
  assert.deepEqual(harness.clearCalls, []);
  assert.deepEqual(harness.populationCalls, []);
});

test('a fault that is no dataset\'s own is said once for every dataset it met; a dataset\'s own fault names it', () => {
  const names = ['Pancreas', 'Lung', 'Tonsil'];
  const host = 'samples.test';
  const unlisted = (name, fault) => ({
    name,
    error: new DataSourceError(`Dataset '${name}' cannot be listed`, 'host-no-such-file', 'local-demo', {
      unlisted: name, cause: hostFaultFailure({ host, what: `${name}.zarr`, ...fault }),
    }),
  });
  const times = (said, words) => said.split(words).length - 1;
  for (const fault of [{ kind: 'offline' }, { kind: 'connection' }, { kind: 'silent' }, { kind: 'refusing' }, { status: 503 }, { status: 429 }]) {
    const what = JSON.stringify(fault);
    const one = describeUnlistedDatasets([unlisted('Lung', fault)]);
    assert.equal(times(one, '“Lung”'), 1, what);
    const said = describeUnlistedDatasets(names.map(name => unlisted(name, fault)));
    assert.equal(times(said, host), times(one, host), `${what}: ${said}`);
    for (const name of names) assert.equal(times(said, name), 1, `${what}: ${said}`);
    // Every dataset of the catalog: none needs its name.
    const all = describeUnlistedDatasets(names.map(name => unlisted(name, fault)), { all: true });
    assert.ok(!names.some(name => all.includes(name)) && all.includes(String(names.length)), `${what}: ${all}`);
  }
  // A file that is not there is each dataset's own; beside it, the others keep their names.
  const mixed = describeUnlistedDatasets([unlisted('Pancreas', { kind: 'missing', status: 404 }), unlisted('Lung', { kind: 'offline' }), unlisted('Tonsil', { kind: 'offline' })], { all: true });
  for (const name of names) assert.ok(mixed.includes(`“${name}”`), mixed);
});

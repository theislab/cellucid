/**
 * The viewer's side of the host channel (`data/viewer-host-source.js`,
 * `data/viewer-channel.js`): configuration, initialization, the commands a
 * host sends over its WebSocket and the events the viewer sends back, the
 * channel's reconnect and end rules, and the pointer delivery around it.
 *
 * Every test talks to a fake host: `fetch` answers `/_cellucid/health` and
 * `/_cellucid/protocol`, and `FakeHostSocket` stands in for the WebSocket,
 * answering `hello` with `welcome` exactly as cellucid-python and cellucid-r
 * do (`viewer-protocol.json`).
 */
import assert from 'node:assert/strict';
import { resolveObjectURL } from 'node:buffer';
import { orderedCellIdentity } from './helpers/ordered-cell-identity.mjs';
import test from 'node:test';

import { SAVE_DEFAULTS } from '../assets/js/app/session/index.js';
import { deliverSelectionToViewerHost } from '../assets/js/app/ui/modules/highlight/selection-notification.js';
import { installViewerHostChannel, installViewerHostSessionBundles } from '../assets/js/app/viewer-host/host-channel.js';
import { installViewerHostView } from '../assets/js/app/viewer-host/host-view.js';
import { DataState } from '../assets/js/app/state/core/data-state.js';
import { ActionRefused } from '../assets/js/app/actions/dispatcher.js';
import { getActions } from '../assets/js/app/actions/index.js';
import { createCellIdentity } from '../assets/js/data/cell-identity.js';
import { requireCellList } from '../assets/js/data/cell-set.js';

import {
  ViewerHostDataSource,
  describeViewerHostCommandFailure,
  describeViewerHostCommandType,
  getViewerHostConfig,
  requireViewerHostInfoPayload,
  requireViewerHostProtocolPayload,
} from '../assets/js/data/viewer-host-source.js';
import {
  getNotificationCenter,
} from '../assets/js/app/notification-center.js';
import {
  DataSourceManager,
} from '../assets/js/data/data-source-manager.js';
import {
  createViewerHostPointerDelivery,
} from '../assets/js/app/viewer-host/pointer-delivery.js';
import {
  VIEWER_ACTION_UNRECORDED,
  VIEWER_BINARY_EVENT_HEADER_FIELDS,
  VIEWER_EVENT_FIELDS,
  VIEWER_HOST_RUNTIMES,
  VIEWER_PROTOCOL_SCHEMA,
  encodeViewerAction,
  encodeViewerLoadSession,
  decodeViewerBinaryCommand,
  encodeViewerCells,
  viewerProtocolDocument,
} from '../assets/js/data/viewer-protocol.js';
import { viewerChannelMessages, viewerChannelUrl, viewerStoppedMessage } from '../assets/js/data/viewer-channel.js';
import { describeStartupFailure } from '../assets/js/app/startup-failure.js';
import { FakeHostSocket, decodeFrames, host, lastSocket } from './helpers/fake-host-socket.mjs';
import { cancellationKind, cancelled } from '../assets/js/utils/abort.js';
import { until } from './helpers/until.mjs';
import { markReported } from '../assets/js/utils/errors.js';

const CURRENT_PROTOCOL = Object.freeze(viewerProtocolDocument());

/**
 * The type of every event the viewer sends in this file's tests, text and
 * binary: the last test holds each to the protocol's declared events.
 */
const sentEventTypes = new Set();
const sendFrame = FakeHostSocket.prototype.send;
FakeHostSocket.prototype.send = function (data) {
  if (this.hello !== null && this.readyState === 1) {
    if (typeof data === 'string') {
      sentEventTypes.add(JSON.parse(data).type);
    } else {
      sentEventTypes.add(data.arrayBuffer().then(buffer => {
        const view = new DataView(buffer);
        return JSON.parse(new TextDecoder().decode(new Uint8Array(buffer, 4, view.getUint32(0, true)))).type;
      }));
    }
  }
  return sendFrame.call(this, data);
};
const protocolFixture = { passthrough: false, document: CURRENT_PROTOCOL, lastHealth: null, runtime: 'python' };
const nativeFetch = globalThis.fetch;
let assignedFetch = nativeFetch;

/** `/_cellucid/info` of a host whose health is `health`: the same server, Python's unless another `runtime` is named. */
function hostInfo(health, runtime = 'python') {
  const { status: _status, ...shared } = health;
  return { ...shared, host: '127.0.0.1', port: 8765, runtime };
}

function fixtureFetch(input, init) {
  const url = String(input);
  if (!protocolFixture.passthrough && url.endsWith('/_cellucid/protocol')) {
    return Promise.resolve(new Response(JSON.stringify(protocolFixture.document), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    }));
  }
  if (!protocolFixture.passthrough && url.endsWith('/_cellucid/info')) {
    // The info of the host whose health this test's fetch answered last.
    return Promise.resolve(new Response(JSON.stringify(hostInfo(protocolFixture.lastHealth, protocolFixture.runtime)), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    }));
  }
  const answered = assignedFetch(input, init);
  if (!url.endsWith('/_cellucid/health')) return answered;
  return Promise.resolve(answered).then(async response => {
    if (response instanceof Response && response.ok) {
      try {
        protocolFixture.lastHealth = await response.clone().json();
      } catch {
        // A malformed health answer is the test's subject; info follows it.
      }
    }
    return response;
  });
}
Object.defineProperty(globalThis, 'fetch', {
  configurable: true,
  get() {
    return fixtureFetch;
  },
  set(value) {
    assignedFetch = value === fixtureFetch ? nativeFetch : value;
  },
});

/** A host's `action` command sent on `socket`: text, or binary when its parameters hold typed arrays. */
/** The page ready for every command: its handlers in place, the host's dataset open. */
function acceptAll(source) {
  source.acceptCommands();
  source.acceptDatasetCommands();
}

function sendAction(socket, requestId, action, params, turn = null, turnLabel = null) {
  const frame = encodeViewerAction({ requestId, action, params, turn, turnLabel });
  if (typeof frame === 'string') socket.hostSend(frame);
  else socket.hostSendBinary(frame);
}

function cellsOf(body) {
  const view = new DataView(body.buffer, body.byteOffset, body.byteLength);
  return Array.from({ length: body.byteLength / 4 }, (_, index) => view.getUint32(index * 4, true));
}

function installWindow(search) {
  const href = `http://127.0.0.1:8765/viewer/${search}`;
  globalThis.window = { location: new URL(href) };
}

async function connectedSource(identity = orderedCellIdentity({ nObs: 100_000 })) {
  installWindow('?viewer=true&viewerId=viewer-1&viewerToken=secret-1');
  globalThis.fetch = async () => viewerHostHealthResponse();
  const source = new ViewerHostDataSource(getViewerHostConfig());
  assert.equal(await source.initialize(), true);
  source.setCellIdentityProvider(() => identity);
  source.setShownDatasetProvider(() => 'example');
  return { source, socket: lastSocket() };
}

function silenceNotifications(t) {
  const notifications = getNotificationCenter();
  const originals = { error: notifications.error, info: notifications.info, consoleError: console.error };
  const raised = [];
  notifications.error = (message, options) => {
    raised.push({ level: 'error', message, options });
    return 'notice';
  };
  notifications.info = (message, options) => {
    raised.push({ level: 'info', message, options });
    return 'notice';
  };
  console.error = () => {};
  t.after(() => {
    notifications.error = originals.error;
    notifications.info = originals.info;
    console.error = originals.consoleError;
  });
  return raised;
}
function deferred() {
  let resolve;
  let reject;
  const promise = new Promise((resolvePromise, rejectPromise) => {
    resolve = resolvePromise;
    reject = rejectPromise;
  });
  return { promise, reject, resolve };
}

function hoverIntent(viewId, cellIndex, offset = 0) {
  return {
    viewId,
    cellIndex,
    position: {
      x: cellIndex + offset,
      y: cellIndex + offset + 0.25,
      z: cellIndex + offset + 0.5,
    },
  };
}

async function nextTask() {
  await new Promise(resolve => setImmediate(resolve));
}

async function waitFor(condition, label) {
  for (let attempt = 0; attempt < 50; attempt++) {
    if (condition()) return;
    await nextTask();
  }
  assert.fail(`Timed out waiting for ${label}.`);
}

function viewerHostHealthResponse() {
  return new Response(JSON.stringify({
    status: 'ok',
    type: 'anndata',
    version: '1.0.0',
    format: 'h5ad',
    n_cells: 3,
    n_genes: 2,
  }), {
    status: 200,
    headers: { 'Content-Type': 'application/json' },
  });
}

test('Viewer host configuration requires one exact viewer id and token', async t => {
  await t.test('current Python URL', () => {
    installWindow('?viewer=true&viewerId=viewer-1&viewerToken=secret-1');
    assert.deepEqual(getViewerHostConfig(), {
      serverUrl: 'http://127.0.0.1:8765/viewer',
      viewerId: 'viewer-1',
      viewerToken: 'secret-1',
    });
  });
  await t.test('current direct AnnData Python URL', () => {
    installWindow(
      '?viewer=true&viewerId=viewer-1&viewerToken=secret-1&anndata=true',
    );
    assert.deepEqual(getViewerHostConfig(), {
      serverUrl: 'http://127.0.0.1:8765/viewer',
      viewerId: 'viewer-1',
      viewerToken: 'secret-1',
    });
  });

  for (const [name, search, code] of [
    ['missing viewer id', '?viewer=true&viewerToken=secret-1', 'viewer-page-address'],
    ['missing viewer token', '?viewer=true&viewerId=viewer-1', 'viewer-page-address'],
    ['noncanonical mode', '?viewer=1&viewerId=viewer-1&viewerToken=secret-1', 'viewer-page-mode-twice'],
    ['duplicate viewer id', '?viewer=true&viewerId=viewer-1&viewerId=viewer-2&viewerToken=secret-1', 'viewer-host-identity'],
    ['duplicate viewer token', '?viewer=true&viewerId=viewer-1&viewerToken=secret-1&viewerToken=secret-2', 'viewer-host-identity'],
    ['whitespace viewer id', '?viewer=true&viewerId=%20viewer-1&viewerToken=secret-1', 'viewer-host-identity'],
    ['whitespace viewer token', '?viewer=true&viewerId=viewer-1&viewerToken=secret%201', 'viewer-host-identity'],
    ['undeclared remote route', '?viewer=true&viewerId=viewer-1&viewerToken=secret-1&remote=https%3A%2F%2Fexample.test', 'viewer-page-address'],
    ['undeclared query field', '?viewer=true&viewerId=viewer-1&viewerToken=secret-1&extra=true', 'viewer-page-address'],
    ['noncanonical AnnData discriminator', '?viewer=true&viewerId=viewer-1&viewerToken=secret-1&anndata=1', 'viewer-page-address'],
    ['duplicate AnnData discriminator', '?viewer=true&viewerId=viewer-1&viewerToken=secret-1&anndata=true&anndata=true', 'viewer-page-address'],
  ]) {
    await t.test(name, () => {
      installWindow(search);
      assert.throws(
        () => getViewerHostConfig(),
        { code },
      );
    });
  }
  // The former key names nothing: a page address with it is not a viewer's.
  await t.test('the retired jupyter key', () => {
    installWindow('?jupyter=true&viewerId=viewer-1&viewerToken=secret-1');
    assert.equal(getViewerHostConfig(), null);
  });
});

test('Viewer host initialization validates both exact Python health variants', async t => {
  installWindow('?viewer=true&viewerId=viewer-1&viewerToken=secret-1');

  await t.test('current direct AnnData server', async () => {
    globalThis.fetch = async () => new Response(JSON.stringify({
      status: 'ok',
      type: 'anndata',
      version: '1.2.3',
      format: 'h5ad',
      n_cells: 120,
      n_genes: 6,
    }), { status: 200 });
    const source = new ViewerHostDataSource();
    assert.equal(await source.initialize(), true);
  });

  await t.test('a server of the page alone, which names no dataset', async () => {
    const answers = {
      '/_cellucid/health': { status: 'ok', type: 'anndata', version: '1.2.3', format: null, n_cells: null, n_genes: null },
      '/_cellucid/datasets': { datasets: [] },
    };
    globalThis.fetch = async url => new Response(JSON.stringify(answers[new URL(url).pathname.replace(/^\/viewer/, '')]), { status: 200 });
    const source = new ViewerHostDataSource();
    assert.equal(await source.initialize(), true);
    assert.deepEqual(await source.listDatasets(), []);
    answers['/_cellucid/datasets'] = { datasets: [{}, {}] };
    await assert.rejects(source.listDatasets(), { code: 'host-dataset-listing' });
  });

  for (const [name, payload, code] of [
    ['fabricated type', {
      status: 'ok', type: 'prepared', version: '1.2.3', format: 'h5ad', n_cells: 120, n_genes: 6,
    }, 'host-health-type'],
    ['noncanonical status', {
      status: 'healthy', type: 'anndata', version: '1.2.3', format: 'h5ad', n_cells: 120, n_genes: 6,
    }, 'host-health-status'],
    ['retired prepared-export server', { status: 'ok', type: 'exported', version: '1.2.3' }, 'record-keys'],
    ['AnnData format missing', {
      status: 'ok',
      type: 'anndata',
      version: '1.2.3',
      n_cells: 120,
      n_genes: 6,
    }, 'record-keys'],
    ['AnnData retired is_backed field', {
      status: 'ok',
      type: 'anndata',
      version: '1.2.3',
      format: 'h5ad',
      is_backed: false,
      n_cells: 120,
      n_genes: 6,
    }, 'record-keys'],
    ['AnnData retired in-memory format', {
      status: 'ok',
      type: 'anndata',
      version: '1.2.3',
      format: 'in-memory',
      n_cells: 120,
      n_genes: 6,
    }, 'host-health-format'],
    ['AnnData numeric coercion', {
      status: 'ok',
      type: 'anndata',
      version: '1.2.3',
      format: 'h5ad',
      n_cells: '120',
      n_genes: 6,
    }, 'host-integer-or-null'],
  ]) {
    await t.test(name, async () => {
      globalThis.fetch = async () => new Response(
        JSON.stringify(payload),
        { status: 200 },
      );
      const source = new ViewerHostDataSource();
      await assert.rejects(source.initialize(), { code });
      assert.equal(source.isConnected(), false);
      assert.equal(source._config, null);
    });
  }
});

test('a viewer host request has no clock of its own: it waits under its owner\'s signal (a busy notebook answers late)', async t => {
  installWindow('?viewer=true&viewerId=viewer-1&viewerToken=secret-1');
  const originalFetch = globalThis.fetch;
  t.after(() => {
    globalThis.fetch = originalFetch;
  });
  t.mock.timers.enable({ apis: ['setTimeout'] });
  let fetchSignal = null;
  globalThis.fetch = (_url, init) => {
    fetchSignal = init.signal;
    return new Promise((_resolve, reject) => {
      init.signal.addEventListener('abort', () => reject(init.signal.reason), {
        once: true,
      });
    });
  };
  const source = new ViewerHostDataSource();
  const owner = new AbortController();
  let settled = false;
  const initialization = source.initialize({ signal: owner.signal }).finally(() => {
    settled = true;
  });
  initialization.catch(() => {});
  const turn = () => new Promise(resolve => setImmediate(resolve));
  await turn();
  assert.notEqual(fetchSignal, null, 'the health request must be in flight');

  // Long after any fixed bound, the request is still waited for.
  t.mock.timers.tick(10 * 60_000);
  await turn();
  assert.equal(settled, false, 'a slow host is not a failed one');
  assert.equal(fetchSignal.aborted, false);

  // Its owner (startup's step) stops it.
  owner.abort(cancelled('superseded', 'Startup moved on.'));
  await assert.rejects(initialization, error => cancellationKind(error) === 'superseded');
  assert.equal(fetchSignal.aborted, true);
  assert.equal(source.isConnected(), false);
});

test('Viewer host initialization propagates the exact health failure', async () => {
  installWindow('?viewer=true&viewerId=viewer-1&viewerToken=secret-1');
  const failure = new Error('health transport failed');
  globalThis.fetch = async () => {
    throw failure;
  };
  const source = new ViewerHostDataSource();
  await assert.rejects(source.initialize(), error => error === failure);
  assert.equal(source.isConnected(), false);
});

test('Viewer host initialization accepts one exact current server health response', async () => {
  installWindow('?viewer=true&viewerId=viewer-1&viewerToken=secret-1');
  globalThis.fetch = async () => new Response(JSON.stringify({
    status: 'ok',
    type: 'anndata',
    version: '1.0.0',
    format: 'h5ad',
    n_cells: 3,
    n_genes: 2,
  }), {
    status: 200,
    headers: { 'Content-Type': 'application/json' },
  });
  const source = new ViewerHostDataSource();
  assert.equal(await source.initialize(), true);
  assert.equal(source.isConnected(), true);
});

test('Viewer host mode does not register or enumerate the unrelated demo catalog', async () => {
  const manager = new DataSourceManager();
  let viewerHostAvailabilityCalls = 0;
  let viewerHostListingCalls = 0;
  manager.registerSource('jupyter', {
    async isAvailable() {
      viewerHostAvailabilityCalls += 1;
      return true;
    },
    async listDatasets() {
      viewerHostListingCalls += 1;
      return [{ id: 'python-dataset', name: 'Python dataset' }];
    },
  });

  await manager.initialize({
    registerDemoCatalog: false,
  });

  // Only the viewer host and the link are registered.
  for (const type of ['jupyter', 'link']) assert.ok(manager.getSource(type), type);
  for (const type of ['local-demo', 'local-user', 'remote']) assert.equal(manager.getSource(type), null, type);
  assert.deepEqual(await manager.getAllDatasets(), [{
    sourceType: 'jupyter',
    datasets: [{ id: 'python-dataset', name: 'Python dataset' }],
    unlisted: [],
    error: null,
  }]);
  assert.equal(viewerHostAvailabilityCalls, 1);
  assert.equal(viewerHostListingCalls, 1);
  assert.equal(manager.getSource('local-demo'), null);
  assert.notEqual(manager.getSource('link'), null);
  // Asked for (an agent's list of datasets, a sample by its name), the samples are the app's own, once.
  const samples = manager.sampleSource();
  assert.equal(samples.getType(), 'local-demo');
  assert.equal(manager.sampleSource(), samples);
  assert.equal(manager.getSource('local-demo'), samples);
});

test('Viewer host hover delivery serializes sends and coalesces to the latest intent', async () => {
  const sends = [];
  const pending = [];
  let active = 0;
  let maximumActive = 0;
  const errors = [];
  const delivery = createViewerHostPointerDelivery({
    notifyHover(cellIndex, position) {
      active += 1;
      maximumActive = Math.max(maximumActive, active);
      sends.push({ cellIndex, position });
      const operation = deferred();
      pending.push(operation);
      return operation.promise.finally(() => {
        active -= 1;
      });
    },
    notifyClick: async () => {},
    reportError: (error, channel) => {
      errors.push({ error, channel });
    },
  });

  const first = hoverIntent('left', 1);
  const intermediate = hoverIntent('right', 2);
  const latest = hoverIntent('right', 3);
  assert.equal(delivery.requestHover(first), true);
  assert.equal(delivery.requestHover(intermediate), true);
  assert.equal(delivery.requestHover(latest), true);
  assert.equal(delivery.requestHover(latest), false);
  assert.deepEqual(sends.map(send => send.cellIndex), [1]);

  pending[0].resolve();
  await nextTask();
  assert.deepEqual(sends.map(send => send.cellIndex), [1, 3]);
  pending[1].resolve();
  await delivery.whenIdle();

  assert.equal(maximumActive, 1);
  assert.deepEqual(sends.map(send => send.cellIndex), [1, 3]);
  assert.equal(delivery.requestHover(latest), false);
  assert.deepEqual(errors, []);
});

test('Viewer host hover preserves a final leave while an older hover is in flight', async () => {
  const sends = [];
  const pending = [];
  const delivery = createViewerHostPointerDelivery({
    notifyHover(cellIndex, position) {
      sends.push({ cellIndex, position });
      const operation = deferred();
      pending.push(operation);
      return operation.promise;
    },
    notifyClick: async () => {},
    reportError: error => {
      throw error;
    },
  });

  delivery.requestHover(hoverIntent('pane', 8));
  delivery.requestHover(hoverIntent('pane', 9));
  delivery.requestHover(null);
  assert.deepEqual(sends.map(send => send.cellIndex), [8]);
  pending[0].resolve();
  await nextTask();
  assert.deepEqual(sends.map(send => send.cellIndex), [8, null]);
  pending[1].resolve();
  await delivery.whenIdle();
  assert.deepEqual(sends.map(send => send.cellIndex), [8, null]);
});

test('a repeated in-flight viewer host hover delivers exactly once after success', async () => {
  const sends = [];
  const operation = deferred();
  const delivery = createViewerHostPointerDelivery({
    notifyHover(cellIndex) {
      sends.push(cellIndex);
      return operation.promise;
    },
    notifyClick: async () => {},
    reportError: error => {
      throw error;
    },
  });
  const intent = hoverIntent('pane', 12);

  assert.equal(delivery.requestHover(intent), true);
  assert.equal(delivery.requestHover(intent), true);
  assert.deepEqual(sends, [12]);
  operation.resolve();
  await delivery.whenIdle();
  assert.deepEqual(sends, [12]);
  assert.equal(delivery.requestHover(intent), false);
});

test('failed viewer host hover remains retryable and commits deduplication only on success', async () => {
  const attempts = [];
  const errors = [];
  const firstFailure = new Error('synthetic hover delivery failure');
  const firstAttempt = deferred();
  const retryAttempt = deferred();
  const delivery = createViewerHostPointerDelivery({
    notifyHover(cellIndex) {
      attempts.push(cellIndex);
      return attempts.length === 1
        ? firstAttempt.promise
        : retryAttempt.promise;
    },
    notifyClick: async () => {},
    reportError: (error, channel) => {
      errors.push({ error, channel });
    },
  });
  const intent = hoverIntent('pane', 5);

  assert.equal(delivery.requestHover(intent), true);
  // A duplicate arriving before settlement remains pending. Success would
  // deduplicate it; failure must retry it.
  assert.equal(delivery.requestHover(intent), true);
  assert.deepEqual(attempts, [5]);
  firstAttempt.reject(firstFailure);
  await nextTask();
  assert.deepEqual(attempts, [5, 5]);
  retryAttempt.resolve();
  await delivery.whenIdle();
  assert.deepEqual(errors, [{
    error: firstFailure,
    channel: 'hover',
  }]);

  assert.deepEqual(attempts, [5, 5]);
  assert.equal(delivery.requestHover(intent), false);
});

test('Viewer host click delivery preserves exact FIFO order across deferred sends', async () => {
  const starts = [];
  const pending = [];
  const delivery = createViewerHostPointerDelivery({
    notifyHover: async () => {},
    notifyClick(cellIndex, modifiers) {
      starts.push({ cellIndex, modifiers });
      const operation = deferred();
      pending.push(operation);
      return operation.promise;
    },
    reportError: error => {
      throw error;
    },
  });

  assert.throws(
    () => delivery.requestClick({
      cellIndex: 9,
      button: 3,
      shift: false,
      ctrl: false,
    }),
    { code: 'pointer-click' },
  );
  for (const cellIndex of [4, 2, 7]) {
    assert.equal(delivery.requestClick({
      cellIndex,
      button: 0,
      shift: cellIndex === 2,
      ctrl: cellIndex === 7,
    }), true);
  }
  assert.deepEqual(starts.map(entry => entry.cellIndex), [4]);
  pending[0].resolve();
  await nextTask();
  assert.deepEqual(starts.map(entry => entry.cellIndex), [4, 2]);
  pending[1].resolve();
  await nextTask();
  assert.deepEqual(starts.map(entry => entry.cellIndex), [4, 2, 7]);
  pending[2].resolve();
  await delivery.whenIdle();
  assert.deepEqual(
    starts.map(entry => entry.modifiers),
    [
      { button: 0, shift: false, ctrl: false },
      { button: 0, shift: true, ctrl: false },
      { button: 0, shift: false, ctrl: true },
    ],
  );
});

test('Viewer host pointer freeze fences queued and future lifecycle work', async () => {
  const hoverStarts = [];
  const clickStarts = [];
  const hoverFirst = deferred();
  const clickFirst = deferred();
  const delivery = createViewerHostPointerDelivery({
    notifyHover(cellIndex) {
      hoverStarts.push(cellIndex);
      return hoverFirst.promise;
    },
    notifyClick(cellIndex) {
      clickStarts.push(cellIndex);
      return clickFirst.promise;
    },
    reportError: error => {
      throw error;
    },
  });

  delivery.requestHover(hoverIntent('pane', 1));
  delivery.requestHover(hoverIntent('pane', 2));
  delivery.requestClick({
    cellIndex: 3,
    button: 0,
    shift: false,
    ctrl: false,
  });
  delivery.requestClick({
    cellIndex: 4,
    button: 0,
    shift: false,
    ctrl: false,
  });
  assert.equal(delivery.freeze(), true);
  assert.equal(delivery.freeze(), false);
  assert.equal(delivery.isFrozen(), true);
  assert.equal(delivery.requestHover(null), false);
  assert.equal(delivery.requestClick({
    cellIndex: 5,
    button: 0,
    shift: false,
    ctrl: false,
  }), false);

  hoverFirst.resolve();
  clickFirst.resolve();
  await delivery.whenIdle();
  assert.deepEqual(hoverStarts, [1]);
  assert.deepEqual(clickStarts, [3]);
});

/**
 * The view of a host viewer (`app/viewer-host/host-view.js`), installed on a
 * stand-in page: a source that records what reaches the host, a viewer whose
 * pick the test sets, a canvas and the page's notifications.
 */
function hostViewPage(t, { pick = null } = {}) {
  const page = { listeners: new Map(), elements: new Map(), appended: [] };
  const element = tag => {
    const made = {
      tagName: tag.toUpperCase(), id: '', style: {}, children: [], attributes: new Map(), textContent: '', listeners: new Map(),
      setAttribute(name, value) { this.attributes.set(name, value); },
      addEventListener(type, listener) { this.listeners.set(type, listener); },
      appendChild(child) { this.children.push(child); if (child.id) page.elements.set(child.id, child); return child; },
      append(...children) { for (const child of children) this.appendChild(child); },
    };
    return made;
  };
  const saved = { document: globalThis.document, window: globalThis.window, setInterval: globalThis.setInterval };
  const intervals = [];
  globalThis.setInterval = (...args) => { intervals.push(args); return saved.setInterval(...args); };
  globalThis.document = {
    body: element('body'),
    createElement: element,
    createTextNode: text => ({ textContent: text }),
    getElementById: id => page.elements.get(id) ?? null,
  };
  globalThis.document.body.appendChild = child => { page.elements.set(child.id, child); page.appended.push(child); return child; };
  globalThis.window = {
    addEventListener(type, listener) { page.listeners.set(type, listener); },
    removeEventListener(type, listener) { if (page.listeners.get(type) === listener) page.listeners.delete(type); },
  };
  t.after(() => Object.assign(globalThis, saved));
  const sent = [];
  const handlers = { message: [], end: [] };
  const viewerHostSource = {
    onMessage: handler => handlers.message.push(handler),
    onChannelEnd: handler => handlers.end.push(handler),
    notifyHover: (cell, position) => { sent.push(['hover', cell, position]); return Promise.resolve(true); },
    notifyClick: (cell, modifiers) => { sent.push(['click', cell, modifiers]); return Promise.resolve(true); },
    getHostRuntime: () => 'python',
    destroy: () => { sent.push(['destroy']); },
  };
  const viewer = { picks: 0, paused: 0, pickCellRecordAtScreen() { this.picks += 1; return pick; }, pause() { this.paused += 1; } };
  const canvasListeners = new Map();
  const canvas = {
    addEventListener: (type, listener) => canvasListeners.set(type, listener),
    getBoundingClientRect: () => ({ left: 0, top: 0, width: 300, height: 200 }),
    // An engine encodes the picture after the call returns.
    toBlob: (done, type) => queueMicrotask(() => done(new Blob([Uint8Array.of(0x89, 0x50, 0x4e, 0x47)], { type }))),
  };
  const notified = [];
  const notifications = {
    dismissAll: () => notified.push(['dismissAll']),
    error: (message, options) => notified.push(['error', message, options.title]),
    info: (message, options) => notified.push(['info', message, options.title]),
  };
  const ends = { destroyed: 0 };
  installViewerHostView({
    viewerHostSource, viewer, canvas, notifications,
    destroyApplication: async () => { ends.destroyed += 1; },
    applicationSignal: new AbortController().signal,
  });
  return {
    page, sent, viewer, notified, ends, intervals,
    move: (x, y) => canvasListeners.get('mousemove')({ clientX: x, clientY: y }),
    click: (x, y, keys = {}) => canvasListeners.get('click')({ clientX: x, clientY: y, button: 0, shiftKey: false, ctrlKey: false, metaKey: false, ...keys }),
    leave: () => canvasListeners.get('mouseleave')({}),
    message: message => { for (const handler of handlers.message) handler(message); },
    end: end => { for (const handler of handlers.end) handler(end); },
    pagehide: event => page.listeners.get('pagehide')?.(event),
  };
}

const PICKED = Object.freeze({ viewId: 'snap_1', cellIndex: 41, position: Object.freeze({ x: 1, y: 2, z: 3 }) });

test('a host viewer sends the cell picked in whichever pane is under the pointer, as the wire names it', async t => {
  const view = hostViewPage(t, { pick: PICKED });
  view.move(10, 20);
  view.click(10, 20, { shiftKey: true });
  view.leave();
  await until(() => view.sent.length === 3);
  assert.deepEqual(view.sent, [
    ['hover', 41, PICKED.position],
    ['click', 41, { button: 0, shift: true, ctrl: false }],
    ['hover', null, null],
  ]);
  assert.deepEqual(view.intervals, [], 'nothing polls the host: the channel\'s end is the stop');
});

test('the channel\'s end freezes the view before it tells the person, and says so once', async t => {
  const view = hostViewPage(t, { pick: PICKED });
  // A normal close of a channel that is not ending the view is not an end.
  view.end({ kind: 'closed', message: '' });
  assert.equal(view.viewer.paused, 0);
  view.end({ kind: 'unreachable', message: 'Python can no longer be reached.' });
  assert.equal(view.viewer.paused, 1, 'the renderer stops');
  const overlay = view.page.elements.get('cellucid-viewer-host-freeze-overlay');
  assert.ok(overlay, 'the last view stays as a still picture');
  const still = overlay.children[0];
  assert.equal(still.tagName, 'IMG');
  await until(() => still.src);
  assert.match(still.src, /^blob:/, 'the picture is a PNG this page holds, not base64 text');
  assert.equal((await resolveObjectURL(still.src)?.arrayBuffer())?.byteLength, 4);
  still.listeners.get('load')();
  assert.equal(resolveObjectURL(still.src), undefined, 'shown once, the PNG is let go');
  // Offers shown before cannot be answered on the frozen page: they go first.
  assert.deepEqual(view.notified, [['dismissAll'], ['error', 'Python can no longer be reached.', 'Viewer disconnected']]);
  assert.equal(overlay.children.at(-1).id, 'cellucid-viewer-host-freeze-caption', 'said on the frozen picture');
  // A host's own stop after it, or another end: said no more.
  view.message({ type: 'freeze' });
  view.end({ kind: 'replaced', message: 'Opened elsewhere.' });
  assert.equal(view.notified.length, 2);
  assert.equal(view.viewer.paused, 1);
  // A frozen view takes no pointer: it asks the viewer for no cell.
  const picks = view.viewer.picks;
  view.move(1, 1);
  view.click(1, 1);
  assert.equal(view.viewer.picks, picks);
  await until(() => view.sent.at(-1)?.[0] === 'destroy');
  assert.equal(view.ends.destroyed, 1, 'the application lets go of what drew the view');
});

test('a host\'s freeze is said as a stop, and a page left for good freezes its view', async t => {
  const stopped = hostViewPage(t);
  stopped.message({ type: 'freeze' });
  assert.deepEqual(stopped.notified.at(-1), ['error', viewerStoppedMessage('python'), 'Viewer stopped']);

  const left = hostViewPage(t);
  // A page kept for going back (the back-forward cache) is not left.
  left.pagehide({ persisted: true });
  assert.equal(left.viewer.paused, 0);
  left.pagehide({ persisted: false });
  assert.equal(left.viewer.paused, 1);
  assert.equal(left.page.listeners.has('pagehide'), false, 'it listens no more');
  assert.equal(left.notified.length, 0, 'leaving says nothing');
});

test('Viewer host command failure names the command and its host for the person watching', () => {
  const FIX = 'The viewer is unchanged; correct the call in the notebook and run it again.';
  assert.deepEqual(
    describeViewerHostCommandFailure(
      'action',
      new Error('There is no field "CD8A" in obs; did you mean CD8B?'),
      'color.by',
      'jupyter',
    ),
    {
      title: 'Jupyter command failed',
      message:
        'The notebook\'s "color.by" action did not run: There is no field "CD8A" in obs; ' +
        `did you mean CD8B? ${FIX}`,
    },
  );
  // Every host is named by its own words (`VIEWER_HOST_RUNTIMES`), and one
  // that has not said what it is by the neutral ones.
  for (const [runtime, { name, label }] of Object.entries(VIEWER_HOST_RUNTIMES)) {
    const card = describeViewerHostCommandFailure('freeze', new Error('boom'), null, runtime);
    assert.equal(card.title, `${label} command failed`);
    assert.ok(card.message.includes(`correct the call in ${name} and run it again.`), runtime);
  }
  assert.deepEqual(describeViewerHostCommandFailure(null, new Error('boom'), null, null), {
    title: 'Host command failed',
    message: 'A command from the program serving this viewer did not run: boom. The viewer is unchanged; ' +
      'correct the call in the program serving this viewer and run it again.',
  });
  assert.throws(() => describeViewerHostCommandFailure(null, new Error('boom'), null, 'perl'), { code: 'protocol-host-runtime' });
  // A reason ending its own sentence is not ended twice (not '… "sample"..
  // The viewer is unchanged').
  assert.equal(
    describeViewerHostCommandFailure('action', new Error('There is no field "x"; the fields are "a" and "b".'), 'color.by', 'jupyter').message,
    `The notebook's "color.by" action did not run: There is no field "x"; the fields are "a" and "b". ${FIX}`,
  );
  // An action named by text that is not a dotted type is not echoed.
  assert.equal(
    describeViewerHostCommandFailure('action', new Error('boom'), '<img src=x>', 'jupyter').message,
    `The notebook's "action" command did not run: boom. ${FIX}`,
  );

  assert.equal(
    describeViewerHostCommandFailure(null, new Error('boom'), null, 'jupyter').message,
    `A command from the notebook did not run: boom. ${FIX}`,
  );

  // A thrown non-Error, or an Error with no message, still produces text a
  // reader can act on rather than an empty or "undefined" notification.
  for (const thrown of [new Error(''), 'plain string', null, undefined, { a: 1 }]) {
    assert.equal(
      describeViewerHostCommandFailure('freeze', thrown, null, 'jupyter').message,
      `The notebook's "freeze" command did not run: the viewer reported no reason. ${FIX}`,
    );
  }

  // Newlines and stack-shaped text are collapsed, and an unbounded message is
  // truncated so one failure cannot fill the notification surface.
  assert.equal(
    describeViewerHostCommandFailure(
      'freeze',
      new Error('first line\n  second line\tthird'),
      null,
      'jupyter',
    ).message.startsWith(
      'The notebook\'s "freeze" command did not run: first line second line third.',
    ),
    true,
  );
  const truncated = describeViewerHostCommandFailure(
    'freeze',
    new Error('x'.repeat(4000)),
    null,
    'jupyter',
  ).message;
  assert.equal(truncated.includes(`${'x'.repeat(999)}…`), true);
  assert.equal(truncated.includes('x'.repeat(1001)), false);

  // Only recognized command types may be named.
  assert.throws(
    () => describeViewerHostCommandFailure('notACommand', new Error('boom'), null, 'jupyter'),
    { code: 'host-command-failure-type' },
  );
});

test('Viewer host command labels are drawn from the exact command set', () => {
  for (const type of ['ping', 'debug_snapshot', 'freeze', 'requestSessionBundle', 'action']) {
    assert.equal(describeViewerHostCommandType({ type }), type);
  }
  for (const data of [
    // Schema 2's state commands are actions now.
    { type: 'highlight' },
    { type: 'setColorBy' },
    { type: 'setField' },
    { type: 'javascript:alert(1)' },
    { type: '__proto__' },
    { type: 'constructor' },
    { type: '' },
    { type: 7 },
    { type: ['action'] },
    {},
    null,
    'action',
    ['action'],
  ]) {
    assert.equal(describeViewerHostCommandType(data), null);
  }
});

const REPORTED_MAPPING = Object.freeze({
  kind: 'anndata',
  embeddings: {
    enabled: [{ key: 'X_umap', columns: [0, 1] }],
    defaults: { '1d': null, '2d': { key: 'X_umap', columns: [0, 1] }, '3d': null },
  },
  knn: 'connectivities',
  geneNames: 'index',
  expression: 'X',
  log1p: {},
  highlyVariable: null,
  latent: null,
  vectorFields: [],
});

test('initialization opens one authenticated channel at the server address and owns its config', async () => {
  installWindow('?viewer=true&viewerId=viewer-1&viewerToken=secret-1');
  const config = getViewerHostConfig();
  const source = new ViewerHostDataSource(config);
  config.viewerId = 'mutated-viewer';
  config.viewerToken = 'mutated-token';
  const requested = [];
  globalThis.fetch = async url => {
    requested.push(String(url));
    return viewerHostHealthResponse();
  };
  const before = FakeHostSocket.instances.length;
  assert.equal(await source.initialize(), true);
  assert.deepEqual(requested, ['http://127.0.0.1:8765/viewer/_cellucid/health']);
  assert.equal(FakeHostSocket.instances.length, before + 1);
  const socket = lastSocket();
  assert.equal(socket.url, 'ws://127.0.0.1:8765/viewer/_cellucid/ws');
  assert.equal(socket.binaryType, 'arraybuffer');
  assert.deepEqual(socket.hello, { type: 'hello', viewerId: 'viewer-1', viewerToken: 'secret-1', schema: VIEWER_PROTOCOL_SCHEMA });
  assert.deepEqual(source.getConnectionInfo(), {
    serverUrl: 'http://127.0.0.1:8765/viewer',
    viewerId: 'viewer-1',
    status: 'connected',
  });
  source.disconnect();
  assert.equal(source.isConnected(), false);
  assert.deepEqual(socket.closedByViewer, { code: 1000, reason: 'Viewer closed' });
});

test('the channel address keeps the server path and maps http to ws and https to wss', () => {
  assert.equal(viewerChannelUrl('http://127.0.0.1:8765'), 'ws://127.0.0.1:8765/_cellucid/ws');
  assert.equal(
    viewerChannelUrl('https://hub.example.org/user/ana/proxy/8765'),
    'wss://hub.example.org/user/ana/proxy/8765/_cellucid/ws',
  );
  assert.throws(() => viewerChannelUrl('file:///tmp'), { code: 'channel-address' });
});

test('a host whose credentials check fails is a clear initialization error', async () => {
  installWindow('?viewer=true&viewerId=viewer-1&viewerToken=wrong-token');
  globalThis.fetch = async () => viewerHostHealthResponse();
  const source = new ViewerHostDataSource(getViewerHostConfig());
  await assert.rejects(source.initialize(), { code: 'viewer-channel-lost' });
  assert.equal(source.isConnected(), false);
});

test('a host that answers HTTP but not the WebSocket names the proxy as the cause', async t => {
  installWindow('?viewer=true&viewerId=viewer-1&viewerToken=secret-1');
  globalThis.fetch = async () => viewerHostHealthResponse();
  host.unreachable = true;
  t.after(() => {
    host.unreachable = false;
  });
  const source = new ViewerHostDataSource(getViewerHostConfig());
  await assert.rejects(
    source.initialize(),
    { code: 'viewer-channel-lost' },
  );
  assert.equal(source.isConnected(), false);
});

test(
  'Viewer host initialization and disconnect fence every deferred health result',
  async t => {
    await t.test('newest initialization owns publication', async () => {
      installWindow('?viewer=true&viewerId=viewer-1&viewerToken=secret-1');
      const firstHealth = deferred();
      const secondHealth = deferred();
      const healthSignals = [];
      let healthCalls = 0;
      globalThis.fetch = async (_url, init = {}) => {
        healthCalls += 1;
        healthSignals.push(init.signal ?? null);
        return healthCalls === 1 ? firstHealth.promise : secondHealth.promise;
      };
      const source = new ViewerHostDataSource(getViewerHostConfig());
      const first = source.initialize();
      const firstRejection = assert.rejects(first, { name: 'AbortError', kind: 'superseded' });
      const second = source.initialize();
      assert.ok(healthSignals[0] instanceof AbortSignal);
      assert.equal(healthSignals[0].aborted, true);

      secondHealth.resolve(viewerHostHealthResponse());
      assert.equal(await second, true);
      firstHealth.resolve(viewerHostHealthResponse());
      await firstRejection;
      assert.equal(source.isConnected(), true);
      source.disconnect();
    });

    await t.test('disconnect retires pending initialization', async () => {
      installWindow('?viewer=true&viewerId=viewer-1&viewerToken=secret-1');
      const health = deferred();
      let healthSignal = null;
      globalThis.fetch = async (_url, init = {}) => {
        healthSignal = init.signal ?? null;
        return health.promise;
      };
      const before = FakeHostSocket.instances.length;
      const source = new ViewerHostDataSource(getViewerHostConfig());
      const initialization = source.initialize();
      const rejection = assert.rejects(initialization, { name: 'AbortError', kind: 'superseded' });
      source.disconnect();
      assert.ok(healthSignal instanceof AbortSignal);
      assert.equal(healthSignal.aborted, true);
      health.resolve(viewerHostHealthResponse());
      await rejection;
      assert.equal(source.isConnected(), false);
      assert.equal(FakeHostSocket.instances.length, before, 'no channel was opened');
    });
  },
);

test('commands that arrive before the app is ready run, in order, once it accepts them, and those of the host\'s dataset once that is open', async () => {
  const { source, socket } = await connectedSource();
  let shown = null;
  source.setShownDatasetProvider(() => shown);
  const seen = [];
  sendAction(socket, 'r1', 'color.by', { field: { source: 'obs', key: 'leiden' } });
  sendAction(socket, 'r2', 'highlight.cells', { cells: Uint32Array.of(1, 2) });
  socket.hostSend({ type: 'requestSessionBundle', requestId: 's1' });
  socket.hostSend({ type: 'freeze' });
  source.onMessage(message => seen.push(message.type));
  source.onAction(async ({ action, params }) => {
    seen.push(params.cells instanceof Uint32Array ? `${action}:${params.cells.join(',')}` : action);
    return { outcome: null, step: null, unrecorded: null, said: [] };
  });
  assert.deepEqual(seen, []);
  source.acceptCommands();
  assert.deepEqual(seen, ['freeze'], 'there is no dataset to color or to capture yet');
  shown = 'example';
  source.acceptDatasetCommands();
  assert.deepEqual(seen, ['freeze', 'color.by', 'highlight.cells:1,2', 'requestSessionBundle']);
  sendAction(socket, 'r3', 'highlight.clear-all', {});
  assert.deepEqual(seen.at(-1), 'highlight.clear-all');
  acceptAll(source);
  assert.equal(seen.length, 5, 'accepting twice replays nothing');
  await waitFor(() => socket.frames.length >= 3, 'an answer to each action');
  assert.deepEqual((await decodeFrames(socket.frames)).map(frame => frame.header?.requestId), ['r1', 'r2', 'r3']);
  source.disconnect();
});

test('a session file the host pushes loads in its place: what the host asks after it waits until it has loaded, or failed', async t => {
  const raised = silenceNotifications(t);
  const { source, socket } = await connectedSource();
  const seen = [];
  const loads = [];
  const ends = [];
  source.onMessage(message => seen.push(message.type));
  source.onAction(async ({ action }) => {
    seen.push(action);
    return { outcome: null, step: null, unrecorded: null, said: [] };
  });
  source.onLoadSession(({ name }) => {
    seen.push(name);
    const { promise, resolve, reject } = deferred();
    ends.push({ resolve, reject });
    loads.push(promise);
    return promise;
  });
  const push = (requestId, name) => socket.hostSendBinary(encodeViewerLoadSession({ requestId, name, replay: null, file: Uint8Array.of(1) }));
  sendAction(socket, 'r1', 'color.by', {});
  push('l1', 'first');
  sendAction(socket, 'r2', 'highlight.cells', {});
  push('l2', 'second');
  acceptAll(source);
  assert.deepEqual(seen, ['color.by', 'first']);
  sendAction(socket, 'r3', 'highlight.clear-all', {});
  socket.hostSend({ type: 'requestSessionBundle', requestId: 's1' });
  assert.deepEqual(seen, ['color.by', 'first']);
  ends[0].resolve({ history: { id: 't-1', name: 'First' }, head: 's4', report: null });
  await waitFor(() => loads.length === 2, 'the second file');
  assert.deepEqual(seen, ['color.by', 'first', 'highlight.cells', 'second']);
  // A load that fails lets the rest go on, and one the page has said is not said twice.
  ends[1].reject(markReported(Object.assign(new Error('the file is damaged'), { code: 'bundle-chunk-length' })));
  await waitFor(() => seen.length === 6, 'the commands after it');
  assert.deepEqual(seen.slice(4), ['highlight.clear-all', 'requestSessionBundle']);
  await waitFor(() => socket.frames.length >= 5, 'an answer to each');
  const answers = (await decodeFrames(socket.frames)).map(frame => frame.header ?? frame);
  assert.deepEqual(answers.filter(answer => ['l1', 'l2'].includes(answer.requestId)).map(answer => [answer.requestId, answer.type, answer.code ?? null]),
    [['l1', 'session_loaded', null], ['l2', 'command_error', 'bundle-chunk-length']]);
  assert.deepEqual(raised, []);
  source.disconnect();
});

test('host commands are checked against their exact keys before any handler', async t => {
  const raised = silenceNotifications(t);
  const { source, socket } = await connectedSource();
  acceptAll(source);
  const actions = [];
  source.onAction(async action => {
    actions.push(action);
    return { outcome: null, step: null, unrecorded: null, said: [] };
  });
  // A frame of the right shape whose values are wrong reaches no handler,
  // and the host is told; the channel stays open.
  for (const command of [
    { type: 'action', requestId: 'r1', action: 'color.by', params: {}, turn: null, turnLabel: null, extra: 1 },
    { type: 'action', requestId: 'r2', action: 'Color by', params: {}, turn: null, turnLabel: null },
    { type: 'action', requestId: 'r3', action: 'color.by', params: [], turn: null, turnLabel: null },
    { type: 'action', requestId: '', action: 'color.by', params: {}, turn: null, turnLabel: null },
    { type: 'action', action: 'color.by', params: {}, turn: null, turnLabel: null },
    // An action names its turn and the turn's label together, or neither.
    { type: 'action', requestId: 'r4', action: 'color.by', params: {}, turn: 'python-turn-1', turnLabel: null },
    { type: 'action', requestId: 'r5', action: 'color.by', params: {} },
  ]) {
    socket.hostSend(command);
  }
  assert.equal(actions.length, 0);
  assert.equal(raised.length, 7);
  const errors = (await decodeFrames(socket.frames)).filter(frame => frame.type === 'command_error');
  // Each names the rule it broke (`code`); a broken protocol has no kind of refusal.
  assert.deepEqual(errors.map(error => [error.command, error.requestId, error.code, error.kind]), [
    ['action', 'r1', 'record-keys', null],
    ['action', 'r2', 'protocol-action-type', null],
    ['action', 'r3', 'protocol-action-params', null],
    ['action', null, 'protocol-action-request-id', null],
    ['action', null, 'record-keys', null],
    ['action', 'r4', 'protocol-action-turn-pair', null],
    ['action', 'r5', 'record-keys', null],
  ]);
  sendAction(socket, 'r6', 'highlight.cells', { label: 'Cycling', cells: Uint32Array.of(0, 4) });
  sendAction(socket, 'r7', 'cells.visibility.set', { cells: null, visible: true });
  sendAction(socket, 'r8', 'color.by', { field: { source: 'obs', key: 'leiden' } }, 'python-turn-1', 'Cluster');
  assert.deepEqual(actions, [
    { action: 'highlight.cells', params: { label: 'Cycling', cells: Uint32Array.of(0, 4) }, turn: null, turnLabel: null, saveFile: null },
    { action: 'cells.visibility.set', params: { cells: null, visible: true }, turn: null, turnLabel: null, saveFile: null },
    { action: 'color.by', params: { field: { source: 'obs', key: 'leiden' } }, turn: 'python-turn-1', turnLabel: 'Cluster', saveFile: null },
  ]);
  assert.throws(() => source.onAction(null), { code: 'host-action-handler' });
  assert.throws(() => source.onAction(async () => null), { code: 'host-action-handler-twice' });
  assert.equal('onHighlight' in source, false);
  assert.equal('onSelectionSync' in source, false);
  source.disconnect();
});

test('a binary command is checked as exactly as the hosts check events', async t => {
  silenceNotifications(t);
  const frame = (header, body = new Uint8Array(0), prefix = null) => {
    const headerBytes = new TextEncoder().encode(typeof header === 'string' ? header : JSON.stringify(header));
    const bytes = new Uint8Array(4 + headerBytes.length + body.length);
    new DataView(bytes.buffer).setUint32(0, prefix ?? headerBytes.length, true);
    bytes.set(headerBytes, 4);
    bytes.set(body, 4 + headerBytes.length);
    return bytes;
  };
  const cells = new Uint8Array(Uint32Array.of(1, 2).buffer);
  const header = {
    type: 'action', requestId: 'r1', action: 'highlight.cells', params: {}, turn: null, turnLabel: null,
    arrays: [{ path: ['cells'], type: 'uint32', length: 2 }],
  };
  const refusals = [
    // A session pushed in: exactly its keys, a name without a folder, a file.
    frame({ type: 'load_session', requestId: 'r2', name: 'a.cellucid-session', replay: null, extra: 1 }, cells),
    frame({ type: 'load_session', requestId: 'r2', name: 'dir/a.cellucid-session', replay: null }, cells),
    frame({ type: 'load_session', requestId: 'r2', name: 'a.cellucid-session', replay: null }),
    frame({ type: 'load_session', requestId: 'r2', name: 'a.cellucid-session', replay: { history: null } }, cells),
    // Schema 2's binary commands.
    frame({ type: 'highlight', color: '#ff0000', label: null }, cells),
    frame({ type: 'setVisibility', visible: true, all: true }),
    // Commands carry no credentials: the channel is the viewer's.
    frame({ ...header, viewerId: 'viewer-1', viewerToken: 'secret-1' }, cells),
    frame({ ...header, arrays: undefined }, cells),
    frame({ ...header, arrays: [] }),
    frame({ ...header, arrays: [{ path: ['cells'], type: 'uint32' }] }, cells),
    frame({ ...header, arrays: [{ path: [], type: 'uint32', length: 2 }] }, cells),
    frame({ ...header, arrays: [{ path: ['cells'], type: 'int32', length: 2 }] }, cells),
    frame({ ...header, params: { cells: [1] } }, cells),
    frame({ ...header, action: 'highlight' }, cells),
    frame(header, Uint8Array.of(...cells, 0)),
    frame(header, cells.subarray(0, 4)),
    frame(header, cells, 400),
    Uint8Array.of(2, 0, 0, 0, 0xff, 0xfe),
    Uint8Array.of(1, 0),
  ];
  for (const refusal of refusals) {
    const { source, socket } = await connectedSource();
    acceptAll(source);
    const ends = [];
    let handled = 0;
    source.onChannelEnd(end => ends.push(end));
    source.onAction(async () => {
      handled += 1;
      return { outcome: null, step: null, unrecorded: null, said: [] };
    });
    source.onMessage(() => {
      handled += 1;
    });
    socket.hostSendBinary(refusal);
    assert.deepEqual(ends.map(end => end.kind), ['protocol'], JSON.stringify([...refusal]));
    assert.equal(socket.closedByViewer.code, 1008);
    assert.equal(handled, 0);
  }
});

test('a session file a host pushes is loaded or replayed by the app\'s handler and answered with the history shown', async t => {
  const raised = silenceNotifications(t);
  const { source, socket } = await connectedSource();
  acceptAll(source);
  const loads = [];
  const report = [{ source: 's1', label: 'Colored by "cell_type"', outcome: 'applied', step: 's1', reason: null, missing: null, note: null }];
  source.onLoadSession(async ({ name, replay, file }) => {
    loads.push({ name, replay, text: new TextDecoder().decode(file) });
    if (name === 'other.cellucid-session' && replay === null) throw new Error('This session was saved on another dataset.');
    return replay === null
      ? { history: { id: 't-1', name: 'T cell analysis' }, head: 's9', report: null }
      : { history: { id: 't-2', name: 'Replay of T cell analysis' }, head: 's1', report };
  });
  const file = new TextEncoder().encode('CELLUCID_SESSION/5\n');
  socket.hostSendBinary(encodeViewerLoadSession({ requestId: 'r1', name: 'shared.cellucid-session', replay: null, file }));
  socket.hostSendBinary(encodeViewerLoadSession({ requestId: 'r2', name: 'other.cellucid-session', replay: null, file }));
  const replay = { history: 'T cell analysis', branch: null, mapping: null };
  socket.hostSendBinary(encodeViewerLoadSession({ requestId: 'r3', name: 'other.cellucid-session', replay, file }));
  await waitFor(() => socket.frames.length >= 3, 'three answers');
  const frames = await decodeFrames(socket.frames);
  assert.deepEqual(frames.filter(frame => frame.type === 'session_loaded'), [
    { type: 'session_loaded', requestId: 'r1', history: { id: 't-1', name: 'T cell analysis' }, head: 's9', report: null },
    { type: 'session_loaded', requestId: 'r3', history: { id: 't-2', name: 'Replay of T cell analysis' }, head: 's1', report },
  ]);
  const errors = frames.filter(frame => frame.type === 'command_error');
  assert.deepEqual(errors.map(error => [error.command, error.requestId, error.reason]), [
    ['load_session', 'r2', 'This session was saved on another dataset.'],
  ]);
  assert.deepEqual(loads, [
    { name: 'shared.cellucid-session', replay: null, text: 'CELLUCID_SESSION/5\n' },
    { name: 'other.cellucid-session', replay: null, text: 'CELLUCID_SESSION/5\n' },
    { name: 'other.cellucid-session', replay, text: 'CELLUCID_SESSION/5\n' },
  ]);
  assert.match(raised[0].message, /^The Python session's "load_session" command did not run/);
  assert.throws(() => source.onLoadSession(null), { code: 'host-session-load-handler' });
  assert.throws(() => source.onLoadSession(async () => null), { code: 'host-session-load-handler-twice' });
  source.disconnect();
});

test('a history change reaches the host while its dataset is shown, and only then', async () => {
  const { source, socket } = await connectedSource();
  let shown = 'example';
  source.setShownDatasetProvider(() => shown);
  const change = { kind: 'step', history: 't-1', head: 's3', step: 's3', branch: 'b0' };
  assert.equal(source.notifyHistoryChanged(change), true);
  shown = null;
  assert.equal(source.notifyHistoryChanged({ ...change, kind: 'moved', step: null }), false);
  shown = 'example';
  assert.equal(source.notifyHistoryChanged({ ...change, kind: 'moved', head: 's2', step: null, branch: null }), true);
  const frames = (await decodeFrames(socket.frames)).filter(frame => frame.type === 'history_changed');
  assert.deepEqual(frames, [
    { type: 'history_changed', kind: 'step', history: 't-1', head: 's3', step: 's3', branch: 'b0' },
    { type: 'history_changed', kind: 'moved', history: 't-1', head: 's2', step: null, branch: null },
  ]);
  assert.throws(() => source.notifyHistoryChanged({ ...change, kind: 'renamed' }), { code: 'protocol-history-changed-kind' });
  assert.throws(() => source.notifyHistoryChanged({ ...change, extra: 1 }), { code: 'record-keys' });
  source.disconnect();
});

test('an action is answered with its outcome and step, or with the command error of its request', async t => {
  const raised = silenceNotifications(t);
  const { source, socket } = await connectedSource();
  acceptAll(source);
  source.onAction(async ({ action, params }) => {
    if (action === 'color.by') return { outcome: null, step: { id: 's3', label: `Colored by ${params.field.key}` }, unrecorded: null, said: ['"PD-1" is "PDCD1" in this dataset.'] };
    if (action === 'history.get') return { outcome: { head: 's3', note: 'Ünïcode' }, step: null, unrecorded: null, said: [] };
    if (action === 'view.picture') return { outcome: { png: new Uint8Array(1) }, step: null, unrecorded: null, said: [] };
    if (action === 'field.rename') throw new ActionRefused('There is no field "cell_typ" in obs; did you mean cell_type?', { code: 'no-such-field' });
    throw new RangeError(`There is no action "${action}"`);
  });
  sendAction(socket, 'r1', 'color.by', { field: { source: 'obs', key: 'leiden' } });
  sendAction(socket, 'r2', 'history.get', {});
  sendAction(socket, 'r3', 'nothing.here', {});
  sendAction(socket, 'r4', 'view.picture', {});
  sendAction(socket, 'r5', 'field.rename', {});
  await waitFor(() => socket.frames.length >= 5, 'five answers');
  const frames = await decodeFrames(socket.frames);
  const results = frames.filter(frame => frame.header?.type === 'action_result');
  assert.deepEqual(results.map(frame => frame.header), [
    { type: 'action_result', requestId: 'r1', step: { id: 's3', label: 'Colored by leiden' }, unrecorded: null, said: ['"PD-1" is "PDCD1" in this dataset.'] },
    { type: 'action_result', requestId: 'r2', step: null, unrecorded: null, said: [] },
  ]);
  assert.deepEqual(results.map(frame => JSON.parse(new TextDecoder().decode(frame.body))), [
    null, { head: 's3', note: 'Ünïcode' },
  ]);
  const errors = frames.filter(frame => frame.type === 'command_error');
  // The action's refusal reaches the host with its rule and its kind; a failure that names no rule, with neither;
  // an answer that cannot be sent, as that: the action ran.
  assert.deepEqual(errors.map(error => [error.command, error.requestId, error.code, error.kind]), [
    ['action', 'r3', null, null], ['action', 'r4', 'viewer-answer-not-sent', null], ['action', 'r5', 'no-such-field', 'no-target'],
  ]);
  assert.match(errors[0].reason, /There is no action "nothing.here"/);
  assert.match(errors[1].reason, /outcome/);
  assert.match(raised[0].message, /^The Python session's "nothing.here" action did not run/);
  assert.match(raised[1].message, /^The Python session's "view.picture" action was done, but its answer could not be sent: /);
  source.disconnect();
});

test('the files an action writes go to the host that takes them, each before its answer; without that they are the browser\'s', async t => {
  const raised = silenceNotifications(t);
  const { source, socket } = await connectedSource();
  acceptAll(source);
  const table = new TextEncoder().encode('cell,cell_type\nAAAC-1,β\n');
  const taken = {};
  source.onAction(async ({ params: { id, name = null }, saveFile }) => {
    taken[id] = saveFile !== null;
    if (saveFile !== null) saveFile(new Blob([table]), name);
    return { outcome: { file: name }, step: null, unrecorded: null, said: [] };
  });
  const take = requestId => socket.hostSend({ type: 'take_files', requestId });
  take('r2');
  sendAction(socket, 'r1', 'cells.export', { id: 'r1' });
  sendAction(socket, 'r2', 'cells.export', { id: 'r2', name: 'Pancreas β cells.csv' });
  // Said of one request, it is said of that one only.
  sendAction(socket, 'r2', 'cells.export', { id: 'again' });
  take('r3');
  sendAction(socket, 'r3', 'cells.export', { id: 'r3', name: '../up.csv' });
  await waitFor(() => socket.frames.length >= 5, 'three answers, a file and a refusal');
  assert.deepEqual(taken, { r1: false, r2: true, again: false, r3: true });
  const frames = await decodeFrames(socket.frames);
  assert.deepEqual(frames.filter(frame => frame.header?.requestId === 'r2').map(({ header }) => header), [
    { type: 'action_file', requestId: 'r2', name: 'Pancreas β cells.csv' },
    { type: 'action_result', requestId: 'r2', step: null, unrecorded: null, said: [] },
    { type: 'action_result', requestId: 'r2', step: null, unrecorded: null, said: [] },
  ]);
  assert.deepEqual(frames.filter(frame => frame.header?.type === 'action_file').map(({ body }) => [...body]), [[...table]]);
  // A name with a folder in it never leaves the page.
  assert.deepEqual(frames.filter(frame => frame.type === 'command_error').map(({ requestId, code }) => [requestId, code]), [['r3', 'host-action-file']]);
  assert.equal(raised.length, 1);
  source.disconnect();
});

test('a command done after its host went away is told as done, never as refused; one refused is told as refused', async t => {
  const raised = silenceNotifications(t);
  /** One command whose handler ends only after the channel has. */
  const afterTheEnd = async (send, answer) => {
    raised.length = 0;
    const { source, socket } = await connectedSource();
    const held = deferred();
    const handler = async () => { await held.promise; return answer(); };
    source.onAction(handler);
    source.onLoadSession(handler);
    source.onMessage(async message => {
      if (message.type !== 'requestSessionBundle') return;
      await held.promise;
      source.sendSessionBundle(message.requestId, new Blob(['CELLUCID_SESSION/5\n']));
    });
    acceptAll(source);
    send(socket);
    await nextTask();
    socket.hostClose(4409, 'opened elsewhere');
    held.resolve();
    await waitFor(() => raised.length > 0, 'a notice');
    await nextTask();
    assert.equal(raised.length, 1);
    assert.deepEqual((await decodeFrames(socket.frames)).filter(frame => frame.type === 'command_error'), []);
    return raised[0];
  };
  const file = new TextEncoder().encode('CELLUCID_SESSION/5\n');
  const color = socket => sendAction(socket, 'r1', 'color.by', { field: null });
  for (const [send, answer, subject] of [
    [color, () => ({ outcome: null, step: { id: 's3', label: 'Cleared the coloring' }, unrecorded: null, said: [] }), '"color.by" action'],
    [socket => socket.hostSendBinary(encodeViewerLoadSession({ requestId: 'r2', name: 'a.cellucid-session', replay: null, file })),
      () => ({ history: { id: 't-1', name: 'Main' }, head: 's1', report: null }), '"load_session" command'],
    [socket => socket.hostSend({ type: 'requestSessionBundle', requestId: 'r3' }), null, '"requestSessionBundle" command'],
  ]) {
    const notice = await afterTheEnd(send, answer);
    assert.deepEqual([notice.level, notice.message],
      ['info', `The Python session's ${subject} was done, but the Python session went away before the answer.`]);
  }
  const refused = await afterTheEnd(color, () => { throw new ActionRefused('There is no field "x".', { code: 'no-such-field' }); });
  assert.equal(refused.level, 'error');
  assert.match(refused.message, /did not run: There is no field "x"\. The viewer is unchanged/);
});

test('a change that made no step is answered with why (unrecorded), one of the closed set, never beside a step', async t => {
  const raised = silenceNotifications(t);
  const { source, socket } = await connectedSource();
  acceptAll(source);
  const answers = new Map([
    ...Object.keys(VIEWER_ACTION_UNRECORDED).map((reason, at) => [`r${at}`, { outcome: null, step: null, unrecorded: reason, said: [] }]),
    // Refused before it is sent: a reason the protocol does not know, a reason beside a step, the key left out.
    ['bad-reason', { outcome: null, step: null, unrecorded: 'forgotten', said: [] }],
    ['reason-and-step', { outcome: null, step: { id: 's3', label: 'Colored by leiden' }, unrecorded: 'unchanged', said: [] }],
    ['no-key', { outcome: null, step: null }],
    ['said-no-list', { outcome: null, step: null, unrecorded: null, said: 'one' }],
  ]);
  const ids = [...answers.keys()];
  source.onAction(async ({ params }) => answers.get(params.id));
  for (const id of ids) sendAction(socket, id, 'color.by', { id });
  await waitFor(() => socket.frames.length >= ids.length, 'every answer');
  const frames = await decodeFrames(socket.frames);
  assert.deepEqual(
    frames.filter(frame => frame.header?.type === 'action_result').map(frame => frame.header),
    Object.keys(VIEWER_ACTION_UNRECORDED).map((reason, at) => ({ type: 'action_result', requestId: `r${at}`, step: null, unrecorded: reason, said: [] })),
  );
  const errors = frames.filter(frame => frame.type === 'command_error');
  assert.deepEqual(errors.map(error => error.requestId), ['bad-reason', 'reason-and-step', 'no-key', 'said-no-list']);
  assert.match(errors[0].reason, /unrecorded/);
  assert.match(errors[1].reason, /unrecorded/);
  assert.match(errors[2].reason, /exactly/);
  assert.match(errors[3].reason, /said/);
  assert.equal(raised.length, 4);
  source.disconnect();
});

test('an agent app\'s commands through the host run through the agent handler and are answered by agent events', async t => {
  const raised = silenceNotifications(t);
  const { source, socket } = await connectedSource();
  acceptAll(source);
  const seen = [];
  source.onAgent({
    list: connection => {
      seen.push(['list', connection]);
      return [{ name: 'color_by', title: 'Color by a field', description: 'Color.', inputSchema: { type: 'object' }, annotations: {} }];
    },
    call: call => {
      seen.push(['call', call]);
      source.sendAgentAsking(call.id, { message: 'Claude Code (local) asks to color by a field.', detail: null });
      source.sendAgentAnswered(call.id, true);
      source.sendAgentProgress(call.id, 'Marker genes: 34%');
      source.sendAgentResult(call.id, { content: [{ type: 'text', text: 'Ünïcode done' }], isError: false });
    },
    cancel: id => seen.push(['cancel', id]),
    answer: (id, allowed) => seen.push(['answer', id, allowed]),
  });
  const connection = { id: 'local-1', client: 'claude-code', summariesOnly: false };
  socket.hostSend({ type: 'agent_list', requestId: 'a1', connection });
  socket.hostSend({ type: 'agent_call', requestId: 'a2', tool: 'color_by', args: { field: { source: 'obs', key: 'leiden' } }, agent: 'Claude Code', connection });
  socket.hostSend({ type: 'agent_cancel', requestId: 'a2' });
  socket.hostSend({ type: 'agent_answer', requestId: 'a3', allowed: false });
  // Not read: a connection id that is no id, arguments that are no object, an extra key.
  socket.hostSend({ type: 'agent_list', requestId: 'a4', connection: { id: 'has space', client: null, summariesOnly: false } });
  socket.hostSend({ type: 'agent_call', requestId: 'a5', tool: 'color_by', args: [], agent: 'Claude Code', connection });
  socket.hostSend({ type: 'agent_cancel', requestId: 'a6', extra: true });
  await waitFor(() => socket.frames.length >= 8, 'the agent events and three command errors');
  assert.deepEqual(seen, [
    ['list', connection],
    ['call', { id: 'a2', tool: 'color_by', args: { field: { source: 'obs', key: 'leiden' } }, agent: 'Claude Code', connection }],
    ['cancel', 'a2'],
    ['answer', 'a3', false],
  ]);
  const frames = await decodeFrames(socket.frames);
  const binary = frames.filter(frame => frame.header !== undefined);
  assert.deepEqual(binary.map(frame => frame.header), [{ type: 'agent_tools', requestId: 'a1' }, { type: 'agent_result', requestId: 'a2' }]);
  assert.equal(JSON.parse(new TextDecoder().decode(binary[0].body))[0].name, 'color_by');
  assert.deepEqual(JSON.parse(new TextDecoder().decode(binary[1].body)), { content: [{ type: 'text', text: 'Ünïcode done' }], isError: false });
  const text = frames.filter(frame => frame.header === undefined);
  assert.deepEqual(text.filter(frame => frame.type.startsWith('agent_')), [
    { type: 'agent_asking', requestId: 'a2', message: 'Claude Code (local) asks to color by a field.', detail: null },
    { type: 'agent_answered', requestId: 'a2', allowed: true },
    { type: 'agent_progress', requestId: 'a2', message: 'Marker genes: 34%' },
  ]);
  const errors = text.filter(frame => frame.type === 'command_error');
  assert.deepEqual(errors.map(error => [error.command, error.requestId]), [['agent_list', 'a4'], ['agent_call', 'a5'], ['agent_cancel', 'a6']]);
  assert.ok(raised.length >= 3);
  assert.throws(() => source.onAgent({ list: () => [] }), { code: 'host-agent-handler' });
  assert.throws(() => source.onAgent({ list() {}, call() {}, cancel() {}, answer() {} }), { code: 'host-agent-handler-twice' });
  source.disconnect();
});

test('an agent\'s call that arrives before the dataset is open waits for it, runs whatever then shows, and never begins once it is stopped', async t => {
  silenceNotifications(t);
  const { source, socket } = await connectedSource();
  source.acceptCommands();
  const seen = [];
  source.onAgent({
    list: () => [],
    call: call => {
      seen.push(call.id);
      source.sendAgentResult(call.id, { content: [], isError: false });
    },
    cancel: id => seen.push(`cancel ${id}`),
    answer: () => {},
  });
  const connection = { id: 'local-1', client: null, summariesOnly: true };
  for (const requestId of ['a1', 'a2']) {
    socket.hostSend({ type: 'agent_call', requestId, tool: 'dataset_summary', args: {}, agent: 'Claude Code', connection });
  }
  socket.hostSend({ type: 'agent_cancel', requestId: 'a1' });
  await waitFor(() => socket.frames.length >= 1, 'the stopped call\'s answer');
  assert.deepEqual(seen, [], 'no call began, and the handler heard of none');
  // The opening ended without the host's dataset on screen: the call runs all the same.
  source.setShownDatasetProvider(() => null);
  source.acceptDatasetCommands();
  await waitFor(() => socket.frames.length >= 2, 'the other call\'s answer');
  assert.deepEqual(seen, ['a2']);
  const answers = await decodeFrames(socket.frames);
  assert.deepEqual(answers.map(({ header, body }) => [header.requestId, JSON.parse(new TextDecoder().decode(body)).isError]), [['a1', true], ['a2', false]]);
  source.disconnect();
});

test('a viewer without an agent handler refuses an agent command as a command error', async t => {
  silenceNotifications(t);
  const { source, socket } = await connectedSource();
  acceptAll(source);
  socket.hostSend({ type: 'agent_list', requestId: 'a1', connection: { id: 'local-1', client: null, summariesOnly: false } });
  await waitFor(() => socket.frames.length >= 1, 'the command error');
  const [error] = await decodeFrames(socket.frames);
  assert.equal(error.type, 'command_error');
  assert.match(error.reason, /cannot take agent calls yet/);
  source.disconnect();
});

test('a host that does not take action results is answered with nothing', async t => {
  silenceNotifications(t);
  protocolFixture.document = { ...CURRENT_PROTOCOL, events: CURRENT_PROTOCOL.events.filter(type => type !== 'action_result') };
  t.after(() => {
    protocolFixture.document = CURRENT_PROTOCOL;
  });
  const { source, socket } = await connectedSource();
  acceptAll(source);
  let applied = 0;
  source.onAction(async () => {
    applied += 1;
    return { outcome: null, step: null, unrecorded: null, said: [] };
  });
  sendAction(socket, 'r1', 'highlight.clear-all', {});
  await nextTask();
  assert.equal(applied, 1);
  assert.deepEqual(socket.frames, []);
  source.disconnect();
});

test('a disconnect lets go of what ran when the channel reopened, as of what ran at its end', async () => {
  const { source } = await connectedSource();
  const before = [];
  source.onChannelReopen(() => before.push('reopened'));
  source.disconnect();
  // Connected again: only what was registered on this connection runs.
  assert.equal(await source.initialize(), true);
  const after = [];
  source.onChannelReopen(() => after.push('reopened'));
  lastSocket().hostClose(1006, '');
  await until(() => after.length > 0, 'the channel to open again');
  assert.deepEqual(after, ['reopened'], 'the channel opened again');
  assert.deepEqual(before, [], 'the disconnected connection\'s callback is gone');
  source.disconnect();
});

test('a frame the viewer cannot read ends the channel as a protocol violation', async t => {
  const raised = [];
  const { source, socket } = await connectedSource();
  source.onChannelEnd(end => raised.push(end));
  socket.hostSend('{not json');
  assert.deepEqual(raised.map(end => end.kind), ['protocol']);
  assert.equal(socket.closedByViewer.code, 1008);
  assert.equal(source.isConnected(), false);
  silenceNotifications(t);
});

test('events go out as exact frames without credentials, binary ones zero-copy', async () => {
  // A subsample, open in another order than the original one (open cells
  // 0, 1, 2, ... are original positions 140000, 0, 139998, 2, ...): cells go
  // out as their original positions, a cell set ascending.
  const kept = new Uint32Array(70_001);
  for (let index = 0; index < kept.length; index++) kept[index] = index * 2;
  const { source, socket } = await connectedSource(orderedCellIdentity({ nObs: 140_002, kept }));
  await source.notifySelection(Uint32Array.of(1, 2, 70000), 'lasso');
  await source.notifyHover(1, { x: 1, y: 2, z: 3 });
  await source.notifyHover(null, null);
  await source.notifyClick(2, { button: 0, shift: false, ctrl: true });
  await source.notifyReady({ dimensions: 2 });
  // A viewer that opened a dataset storing no embedding shows none.
  await source.notifyReady({ dimensions: null });
  const bundle = new Blob([new TextEncoder().encode('CELLUCID_SESSION\n')]);
  assert.equal(source.sendSessionBundle('request-1', bundle), true);

  const frames = await decodeFrames(socket.frames);
  assert.deepEqual(frames[0].header, { type: 'selection', source: 'lasso' });
  assert.deepEqual(cellsOf(frames[0].body), [0, 70000, 139998]);
  assert.deepEqual(frames.slice(1, 6), [
    { type: 'hover', cell: 0, position: { x: 1, y: 2, z: 3 } },
    { type: 'hover', cell: null, position: null },
    { type: 'click', cell: 139998, button: 0, shift: false, ctrl: true },
    { type: 'ready', n_cells: 70_001, n_obs: 140_002, dimensions: 2 },
    { type: 'ready', n_cells: 70_001, n_obs: 140_002, dimensions: null },
  ]);
  assert.deepEqual(frames[6].header, { type: 'session_bundle', requestId: 'request-1' });
  assert.equal(new TextDecoder().decode(frames[6].body), 'CELLUCID_SESSION\n');
  for (const frame of frames) {
    const record = frame.header ?? frame;
    assert.equal(Object.hasOwn(record, 'viewerId'), false);
    assert.equal(Object.hasOwn(record, 'viewerToken'), false);
  }

  const sentBefore = socket.frames.length;
  await assert.rejects(source.notifyReady({}), { code: 'record-keys' });
  await assert.rejects(source.notifyReady({ dimensions: 0 }), { code: 'host-ready-dimensions' });
  await assert.rejects(source.notifySelection(Uint32Array.of(1, 2)), { code: 'host-text' });
  await assert.rejects(source.notifySelection(Uint32Array.of(2, 1), 'lasso'), { code: 'protocol-cells-order' });
  await assert.rejects(source.notifyClick(2, { button: '0', shift: false, ctrl: false }), { code: 'host-click-button' });
  await assert.rejects(source.notifyHover(2, { x: 1, y: Number.NaN, z: 3 }), { code: 'host-hover-position' });
  assert.throws(() => source.sendSessionBundle('request-2', new Blob([])), { code: 'host-session-bundle' });
  assert.equal(socket.frames.length, sentBefore);
  source.disconnect();
});

test('no event names cells while the viewer shows a dataset the host did not open', async () => {
  const { source, socket } = await connectedSource(orderedCellIdentity({ nObs: 10 }));
  let shown = null;
  source.setShownDatasetProvider(() => shown);
  const before = socket.frames.length;
  assert.equal(await source.notifySelection(Uint32Array.of(1, 2), 'lasso'), false);
  assert.equal(await source.notifyHover(1, { x: 1, y: 2, z: 3 }), false);
  assert.equal(await source.notifyClick(2, { button: 0, shift: false, ctrl: false }), false);
  assert.equal(socket.frames.length, before);
  // Nor does a session: another dataset's session is that dataset's
  // (its link, its highlights), never the notebook's to receive.
  const bundle = new Blob([new TextEncoder().encode('CELLUCID_SESSION\n')]);
  assert.throws(() => source.sendSessionBundle('request-1', bundle), { code: 'viewer-host-other-dataset' });
  assert.equal(socket.frames.length, before);
  shown = 'example';
  assert.equal(await source.notifySelection(Uint32Array.of(1, 2), 'lasso'), true);
  assert.equal(socket.frames.length, before + 1);
  assert.equal(source.sendSessionBundle('request-2', bundle), true);
  assert.throws(() => source.setShownDatasetProvider('example'), { code: 'host-shown-dataset-provider' });
  source.disconnect();
});

test('a session request while another dataset is shown is answered with a command error, and no session is made', async t => {
  silenceNotifications(t);
  const { source, socket } = await connectedSource(orderedCellIdentity({ nObs: 10 }));
  source.setShownDatasetProvider(() => null);
  let asked = 0;
  source.onMessage(message => {
    if (message.type === 'requestSessionBundle') asked += 1;
  });
  acceptAll(source);
  const sent = socket.frames.length;
  socket.hostSend(JSON.stringify({ type: 'requestSessionBundle', requestId: 'r-1' }));
  // Answered: the request was handled, and the app was not asked.
  await waitFor(() => socket.frames.length > sent, 'the request answered');
  assert.equal(asked, 0, 'the app is not asked to capture another dataset\'s session');
  const frames = await decodeFrames(socket.frames);
  const error = frames.map(frame => frame.header ?? frame).find(frame => frame.type === 'command_error');
  assert.equal(error?.command, 'requestSessionBundle');
  assert.equal(error.requestId, 'r-1', 'the error answers the request it names');
  assert.equal(error.code, 'viewer-host-other-dataset');
  source.disconnect();
});

test('the page of an agent\'s server gives the session of whatever the agent opened in it', async t => {
  silenceNotifications(t);
  protocolFixture.runtime = 'cellucid-mcp';
  t.after(() => { protocolFixture.runtime = 'python'; });
  const { source, socket } = await connectedSource(orderedCellIdentity({ nObs: 10 }));
  source.setShownDatasetProvider(() => null);
  const asked = [];
  source.onMessage(message => asked.push(message));
  acceptAll(source);
  socket.hostSend(JSON.stringify({ type: 'requestSessionBundle', requestId: 'r-1' }));
  await waitFor(() => asked.length > 0, 'the app asked for the session');
  assert.deepEqual(asked, [{ type: 'requestSessionBundle', requestId: 'r-1' }]);
  assert.equal(source.sendSessionBundle('r-1', new Blob(['CELLUCID_SESSION/5\n'])), true);
  source.disconnect();
});

test('a selection of more cells than a hash set can hold is decoded, checked, delivered and encoded whole, without a copy', async () => {
  // A JavaScript Set or Map holds at most 2^24 entries; a selection can hold more.
  const count = 17_000_000;
  assert.ok(count > 2 ** 24);
  const many = new Uint32Array(count);
  for (let index = 0; index < many.length; index++) many[index] = index;
  // A host's highlight of them, as one binary command.
  const command = decodeViewerBinaryCommand(encodeViewerAction({ requestId: 'r-1', action: 'highlight.cells', params: { cells: many }, turn: null, turnLabel: null }));
  assert.equal(command.params.cells.length, count);
  assert.equal(command.params.cells[count - 1], count - 1);
  // The page's own cell lists are checked whole.
  assert.equal(requireCellList(many, count, 'A selection'), many);
  // A selection made here reaches the host's source as the very list.
  let delivered = null;
  assert.equal(await deliverSelectionToViewerHost({
    viewerHostSource: { notifySelection: async cells => { delivered = cells; } },
    cellIndices: many,
    source: 'lasso',
    onFailure: () => {},
  }), true);
  assert.equal(delivered, many);
  const started = performance.now();
  const encoded = encodeViewerCells(many);
  const elapsed = performance.now() - started;
  assert.equal(encoded.byteLength, many.length * 4);
  assert.equal(new DataView(encoded.buffer, encoded.byteOffset).getUint32((many.length - 1) * 4, true), many.length - 1);
  // On a little-endian host the cells' own bytes are the wire's.
  assert.equal(encoded.buffer, many.buffer);
  console.log(`[viewer channel] encoded ${many.length.toLocaleString('en-US')} cells in ${elapsed.toFixed(0)} ms`);
});

test('the protocol declares exactly the events the hosts read', () => {
  const declared = new Set([
    ...Object.keys(VIEWER_EVENT_FIELDS),
    ...Object.keys(VIEWER_BINARY_EVENT_HEADER_FIELDS),
  ]);
  assert.deepEqual([...declared].sort(), CURRENT_PROTOCOL.events);
});

test('the host\'s session requests are answered as Save writes the session, once the changes under way have landed', async () => {
  const sent = [];
  let onMessage = null;
  let land = () => {};
  const landed = new Promise(resolve => { land = resolve; });
  installViewerHostSessionBundles({
    viewerHostSource: { onMessage: handler => { onMessage = handler; }, sendSessionBundle: (id, bundle) => sent.push([id, bundle]) },
    sessionSerializer: { createSessionBundle: async options => ({ asked: options }) },
    actions: { whenLanded: () => landed },
  });
  await onMessage({ type: 'hover' });
  const answering = onMessage({ type: 'requestSessionBundle', requestId: 'r-7' });
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(sent, [], 'a coloring still being read is waited for');
  land();
  await answering;
  assert.deepEqual(sent, [['r-7', { asked: { choice: SAVE_DEFAULTS } }]]);
});

test('the channel accepts the host\'s commands only once every handler is in place, and answers a change once its results are sent', async t => {
  const calls = [];
  const registered = {};
  const recordingSource = new Proxy({
    type: 'jupyter', isConnected: () => true, acceptsEvent: () => true, getShownHostDataset: () => 'example', getHostRuntime: () => 'python',
  }, {
    get(target, property) {
      if (property in target) return target[property];
      return (...args) => {
        calls.push(property);
        registered[property] = args[0];
        return property.startsWith('notify') ? Promise.resolve(true) : undefined;
      };
    },
  });
  // The page's state: two cells and no field.
  const state = new DataState({}, null);
  Object.assign(state, {
    pointCount: 2, highlightArray: new Uint8Array(2), categoryTransparency: new Uint8Array(2).fill(1), obsData: { fields: [] }, cellIdentity: createCellIdentity({ nObs: 2 }),
  });
  state.ensureHighlightPage();
  const stateListeners = [];
  const on = state.on.bind(state);
  state.on = (event, listener) => {
    stateListeners.push(event);
    return on(event, listener);
  };
  const loadedFiles = [];
  const channel = installViewerHostChannel({
    viewerHostSource: recordingSource,
    state,
    dataSourceManager: { getCurrentSourceType: () => 'jupyter', getCurrentDatasetId: () => 'example' },
    sessionSerializer: {},
    loadSession: async file => { loadedFiles.push(file.name); },
    datasetHistories: { current: () => ({ active: { id: 't1', name: 'Workflow', headId: 's3' } }) },
    // The page's computed data with nothing computed.
    computed: { mounted: () => ({ results: [], inputs: {} }), statusOf: () => null, subscribe: () => () => {} },
    agentPresence: null,
  });
  const handlers = ['setCellIdentityProvider', 'setShownDatasetProvider', 'onAction', 'onLoadSession', 'onAgent', 'onChannelEnd'];
  for (const handler of handlers) assert.ok(calls.includes(handler), handler);
  assert.equal(calls.at(-1), 'acceptCommands', 'commands run once everything that answers them exists');
  assert.equal(calls.filter(call => call === 'acceptCommands').length, 1);
  assert.ok(stateListeners.includes('mapping:changed'), 'every mapping change reaches the host');

  await channel.results.resync();
  t.after(getActions().provide('highlight.cells', () => {
    state.addHighlightDirect({ type: 'annotation', label: 'Two', cellIndices: Uint32Array.of(0, 1) });
    return { cells: 2 };
  }));
  calls.length = 0;
  await registered.onAction({ action: 'highlight.cells', params: { cells: [0, 1] }, turn: null, turnLabel: null });
  assert.deepEqual([calls.includes('notifyResult'), registered.notifyResult.meta?.label], [true, 'Two']);

  const answer = await registered.onLoadSession({ name: 'work.cellucid-session', replay: null, file: Uint8Array.of(1) });
  assert.deepEqual([loadedFiles, answer], [['work.cellucid-session'], { history: { id: 't1', name: 'Workflow' }, head: 's3', report: null }]);
});

test('a dropped channel reopens at once and sends what waited, in order, with the newest hover', async t => {
  silenceNotifications(t);
  const { source, socket } = await connectedSource();
  acceptAll(source);
  const ends = [];
  let reopened = 0;
  source.onChannelEnd(end => ends.push(end));
  // The app sends its results snapshot again on each reopen.
  source.onChannelReopen(() => { reopened += 1; });
  socket.hostClose(1006);
  // While it reconnects, events wait.
  await source.notifyHover(1, { x: 1, y: 1, z: 1 });
  await source.notifyClick(1, { button: 0, shift: false, ctrl: false });
  await source.notifyHover(2, { x: 2, y: 2, z: 2 });
  await source.notifySelection(Uint32Array.of(4, 5), 'knn');
  await source.notifyHover(3, { x: 3, y: 3, z: 3 });
  await waitFor(() => lastSocket() !== socket && lastSocket().frames.length === 3, 'the reopened channel');
  const again = lastSocket();
  assert.deepEqual(again.hello, { type: 'hello', viewerId: 'viewer-1', viewerToken: 'secret-1', schema: VIEWER_PROTOCOL_SCHEMA });
  const frames = await decodeFrames(again.frames);
  // Open cell 3 is original position 1 (`orderedCellIdentity`).
  assert.deepEqual(frames[0], { type: 'hover', cell: 1, position: { x: 3, y: 3, z: 3 } });
  assert.deepEqual(frames[1].type, 'click');
  assert.deepEqual(frames[2].header, { type: 'selection', source: 'knn' });
  assert.deepEqual(ends, []);
  assert.equal(reopened, 1);
  assert.equal(source.isConnected(), true);
  // Commands keep arriving on the new socket; the old one is ignored.
  const seen = [];
  source.onMessage(message => seen.push(message.type));
  socket.hostSend({ type: 'resetCamera' });
  again.hostSend({ type: 'freeze' });
  assert.deepEqual(seen, ['freeze']);
  source.disconnect();
});

test('a replaced, stopped or unreachable channel ends once, without reopening', async t => {
  silenceNotifications(t);
  for (const [code, kind] of [[4409, 'replaced'], [1001, 'stopped'], [4401, 'stopped'], [1008, 'protocol']]) {
    const { source, socket } = await connectedSource();
    const ends = [];
    source.onChannelEnd(end => ends.push(end));
    const count = FakeHostSocket.instances.length;
    socket.hostClose(code, 'bye');
    await nextTask();
    await nextTask();
    assert.deepEqual(ends.map(end => end.kind), [kind], `code ${code}`);
    assert.equal(FakeHostSocket.instances.length, count, `code ${code} opens nothing`);
    assert.equal(source.isConnected(), false);
    await assert.rejects(source.notifyReady({ nCells: 1, dimensions: 2 }), { code: 'viewer-host-not-connected' });
  }
});

test('a reopen that fails is told apart by one health request', async t => {
  silenceNotifications(t);
  for (const [healthy, kind, message] of [
    [true, 'unreachable', /does not pass WebSockets/],
    [false, 'stopped', /no longer answers/],
  ]) {
    const { source, socket } = await connectedSource();
    const ends = [];
    source.onChannelEnd(end => ends.push(end));
    let healthCalls = 0;
    globalThis.fetch = async () => {
      healthCalls += 1;
      if (healthy) return viewerHostHealthResponse();
      throw new TypeError('Failed to fetch');
    };
    host.unreachable = true;
    socket.hostClose(1006);
    await waitFor(() => ends.length === 1, 'the channel end');
    host.unreachable = false;
    assert.equal(ends[0].kind, kind);
    assert.match(ends[0].message, message);
    assert.equal(healthCalls, 1, 'one health request, no polling');
  }
});

test('a failed notebook command is announced in the viewer and reported to the host', async t => {
  const { source, socket } = await connectedSource();
  acceptAll(source);
  const notifications = getNotificationCenter();
  const originalNotify = notifications.error;
  const originalConsoleError = console.error;
  const raised = [];
  const logged = [];
  notifications.error = (message, options) => {
    raised.push({ message, options });
    return 'jupyter-command-failure-test';
  };
  console.error = (...args) => {
    logged.push(args);
  };
  t.after(() => {
    notifications.error = originalNotify;
    console.error = originalConsoleError;
    source.disconnect();
  });

  source.onAction(async () => {
    throw new Error('There is no field "CD8A" in obs');
  });
  sendAction(socket, 'r1', 'color.by', { field: { source: 'obs', key: 'CD8A' } });
  await nextTask();
  assert.equal(raised.length, 1);
  assert.equal(
    raised[0].message,
    // The host is named as its info's runtime (`python`) names it.
    'The Python session\'s "color.by" action did not run: There is no field "CD8A" in obs. ' +
    'The viewer is unchanged; correct the call in the Python session and run it again.',
  );
  assert.deepEqual(raised[0].options, {
    category: 'connectivity',
    title: 'Python command failed',
    duration: 0,
  });
  assert.equal(logged.length, 1);
  assert.match(logged[0][0], /^\[ViewerHost\] The Python session's "color.by" action/);
  assert.deepEqual(await decodeFrames(socket.frames), [{
    type: 'command_error',
    command: 'action',
    requestId: 'r1',
    reason: 'There is no field "CD8A" in obs',
    code: null,
    kind: null,
  }]);

  // A command that fails in its handler at once reaches the same surface.
  raised.length = 0;
  source.onMessage(() => {
    throw new Error('freeze failed');
  });
  socket.hostSend({ type: 'freeze' });
  assert.equal(raised.length, 1);
  assert.match(raised[0].message, /^The Python session's "freeze" command did not run: freeze failed\./);

  // An unknown command type is never echoed into the notification, and the
  // host is not told of a command it cannot have sent.
  raised.length = 0;
  const framesBefore = socket.frames.length;
  for (const type of ['javascript:alert(1)', '<img src=x onerror=alert(1)>']) {
    socket.hostSend({ type });
  }
  assert.equal(raised.length, 2);
  for (const { message } of raised) {
    assert.match(message, /^A command from the Python session did not run:/);
    assert.equal(message.includes('alert'), false);
  }
  assert.equal(socket.frames.length, framesBefore);

  // Reporting is last-resort: a broken notification surface must not turn
  // the channel's message handler into a thrown failure.
  logged.length = 0;
  notifications.error = () => {
    throw new Error('notification surface unavailable');
  };
  socket.hostSend({ type: 'freeze' });
  assert.equal(logged.length, 2);
  assert.match(logged[1][0], /^\[ViewerHost\] Host command failure notice failed:/);
});

function protocolServer(protocolResponse, runtime = 'python') {
  return async url => {
    const text = String(url);
    if (text.endsWith('/_cellucid/health')) return viewerHostHealthResponse();
    if (text.endsWith('/_cellucid/protocol')) return protocolResponse();
    if (text.endsWith('/_cellucid/info')) {
      const health = await viewerHostHealthResponse().json();
      return new Response(JSON.stringify(hostInfo(health, runtime)), { status: 200 });
    }
    throw new Error(`unexpected request ${text}`);
  };
}

test('initialization reads the host protocol and gates events on it', async t => {
  installWindow('?viewer=true&viewerId=viewer-1&viewerToken=secret-1');
  protocolFixture.passthrough = true;
  t.after(() => {
    protocolFixture.passthrough = false;
  });
  const requested = [];
  // A host that accepts every event but data_mapping.
  const narrow = { ...CURRENT_PROTOCOL, events: CURRENT_PROTOCOL.events.filter(type => type !== 'data_mapping') };
  const server = protocolServer(() => new Response(JSON.stringify(narrow), { status: 200 }));
  globalThis.fetch = async (url, init) => {
    requested.push(String(url));
    return server(url, init);
  };
  const source = new ViewerHostDataSource(getViewerHostConfig());
  assert.equal(await source.initialize(), true);
  const socket = lastSocket();
  assert.deepEqual(requested, [
    'http://127.0.0.1:8765/viewer/_cellucid/health',
    'http://127.0.0.1:8765/viewer/_cellucid/protocol',
    'http://127.0.0.1:8765/viewer/_cellucid/info',
  ]);
  // The host is named by its info's runtime, by the protocol's names.
  assert.equal(source.getHostLabel(), 'Python');
  assert.equal(source.acceptsEvent('data_mapping'), false);
  assert.equal(
    await source.notifyDataMapping({ origin: 'notebook', mapping: REPORTED_MAPPING }),
    false,
  );
  assert.deepEqual(socket.frames, []);
  await assert.rejects(
    source.notifyDataMapping({ origin: 'user', requestId: null, mapping: REPORTED_MAPPING }),
    { code: 'record-keys' },
  );
  await assert.rejects(
    source.notifyDataMapping({ origin: 'url', mapping: REPORTED_MAPPING }),
    { code: 'host-data-mapping-origin' },
  );
  source.disconnect();
});

test('a host of another release is refused before the channel, naming what to update, and hears of it', async t => {
  installWindow('?viewer=true&viewerId=viewer-1&viewerToken=secret-1');
  protocolFixture.passthrough = true;
  t.after(() => {
    protocolFixture.passthrough = false;
  });
  const older = { ...CURRENT_PROTOCOL, schema: VIEWER_PROTOCOL_SCHEMA - 1 };
  const newer = { ...CURRENT_PROTOCOL, schema: VIEWER_PROTOCOL_SCHEMA + 1, more: ['a key this viewer does not know'] };
  const { schema: _schema, ...unnumbered } = CURRENT_PROTOCOL;
  for (const [answer, says, heard] of [
    // A package from before the protocol document, and one from before its number.
    [() => new Response('missing', { status: 404 }), 'olderPackage', false],
    [() => new Response(JSON.stringify(unnumbered), { status: 200 }), 'olderPackage', false],
    [() => new Response(JSON.stringify(older), { status: 200 }), 'olderPackage', true],
    [() => new Response(JSON.stringify(newer), { status: 200 }), 'olderPage', true],
  ]) {
    for (const runtime of ['jupyter', 'r', 'cellucid-serve', 'a runtime this viewer does not know']) {
      const sockets = FakeHostSocket.instances.length;
      globalThis.fetch = protocolServer(answer, runtime);
      const source = new ViewerHostDataSource(getViewerHostConfig());
      const refusal = await source.initialize().then(() => null, error => error);
      assert.equal(refusal?.code, 'host-other-release', runtime);
      // The startup page says it as it is; a host that names itself in no word this viewer knows is not named.
      const known = Object.hasOwn(VIEWER_HOST_RUNTIMES, runtime) ? runtime : null;
      const screen = describeStartupFailure(refusal, { webgl2Available: true, hasLaunchSettings: true });
      assert.equal(screen.sentence, viewerChannelMessages(known)[says]);
      assert.equal(source.isConnected(), false);
      // The host that compares numbers is told this viewer's, so whoever waits there hears why.
      assert.equal(FakeHostSocket.instances.length - sockets, heard ? 1 : 0);
      if (heard) {
        await until(() => lastSocket().hello !== null, 'the viewer said hello');
        assert.equal(lastSocket().hello.schema, VIEWER_PROTOCOL_SCHEMA);
      }
    }
  }
});

test('a viewer its notebook stopped before the page was up says so', async () => {
  installWindow('?viewer=true&viewerId=viewer-1&viewerToken=secret-1');
  globalThis.fetch = async () => new Response('The viewer was stopped', { status: 410 });
  const refusal = await new ViewerHostDataSource(getViewerHostConfig()).initialize().then(() => null, error => error);
  assert.equal(refusal?.code, 'viewer-channel-lost');
  const screen = describeStartupFailure(refusal, { webgl2Available: true, hasLaunchSettings: true });
  assert.equal(screen.sentence, viewerChannelMessages(null).forgotten);
});

test('a malformed protocol of this release fails by the rule it breaks', async t => {
  installWindow('?viewer=true&viewerId=viewer-1&viewerToken=secret-1');
  protocolFixture.passthrough = true;
  t.after(() => {
    protocolFixture.passthrough = false;
  });
  for (const [body, code] of [
    [{ channel: '_cellucid/ws', events: ['ready'] }, 'record-keys'],
    [{ channel: '_cellucid/ws', events: ['ready', 'ready'], commands: [] }, 'host-list-repeat'],
    [{ channel: '_cellucid/ws', events: ['ready'], commands: [7] }, 'host-text'],
    [{ channel: '_cellucid/ws', events: 'ready', commands: [] }, 'host-list'],
    [{ channel: '_cellucid/ws', events: [], commands: [], version: '1' }, 'record-keys'],
    [{ channel: 'elsewhere', events: [], commands: [] }, 'host-channel-path'],
  ]) {
    globalThis.fetch = protocolServer(() => new Response(JSON.stringify({ schema: VIEWER_PROTOCOL_SCHEMA, ...body }), { status: 200 }));
    const source = new ViewerHostDataSource(getViewerHostConfig());
    await assert.rejects(source.initialize(), { code });
    assert.equal(source.isConnected(), false);
  }
  // A newer host's command this viewer does not know yet is not refused here.
  assert.equal(
    requireViewerHostProtocolPayload({
      schema: VIEWER_PROTOCOL_SCHEMA, channel: '_cellucid/ws', events: [], commands: ['action', 'later'],
    }).commands.has('later'),
    true,
  );
  globalThis.fetch = protocolServer(() => new Response('down', { status: 503 }));
  const source = new ViewerHostDataSource(getViewerHostConfig());
  await assert.rejects(source.initialize(), { code: 'viewer-host-http-error' });
  // A refusal of the host's own is said in its words.
  const refused = () => new Response('Free some space, then show it again.', { status: 500, headers: { 'Cellucid-Refusal': 'viewer-layout-failed' } });
  globalThis.fetch = protocolServer(refused);
  await assert.rejects(new ViewerHostDataSource(getViewerHostConfig()).initialize(), { code: 'server-refusal', message: 'Free some space, then show it again.' });
  assert.deepEqual(requireViewerHostProtocolPayload(CURRENT_PROTOCOL).channel, '_cellucid/ws');
});

test('the host is named from its server info, and an unknown runtime is refused', async t => {
  installWindow('?viewer=true&viewerId=viewer-1&viewerToken=secret-1');
  protocolFixture.passthrough = true;
  t.after(() => {
    protocolFixture.passthrough = false;
  });
  const protocol = () => new Response(JSON.stringify(CURRENT_PROTOCOL), { status: 200 });
  for (const runtime of Object.keys(VIEWER_HOST_RUNTIMES)) {
    globalThis.fetch = protocolServer(protocol, runtime);
    const source = new ViewerHostDataSource(getViewerHostConfig());
    assert.equal(source.getHostRuntime(), null);
    assert.equal(source.getHostLabel(), null);
    assert.equal(await source.initialize(), true);
    assert.equal(source.getHostRuntime(), runtime);
    assert.equal(source.getHostLabel(), VIEWER_HOST_RUNTIMES[runtime].label);
    source.disconnect();
  }
  globalThis.fetch = protocolServer(protocol, 'perl');
  const source = new ViewerHostDataSource(getViewerHostConfig());
  await assert.rejects(
    source.initialize(),
    { code: 'host-info-runtime' },
  );
  const health = { status: 'ok', type: 'anndata', version: '1.0.0', format: 'h5ad', n_cells: 3, n_genes: 2 };
  assert.throws(
    () => requireViewerHostInfoPayload({ ...hostInfo(health, 'r'), n_cells: 4 }, health),
    { code: 'host-info-health' }
  );
});

test('a host that reads paths is asked for one with the viewer\'s token; no other host is asked', async t => {
  installWindow('?viewer=true&viewerId=viewer-1&viewerToken=secret-1');
  protocolFixture.passthrough = true;
  t.after(() => { protocolFixture.passthrough = false; });
  const protocol = () => new Response(JSON.stringify(CURRENT_PROTOCOL), { status: 200 });
  const asked = [];
  let answer = null;
  const connect = async runtime => {
    const server = protocolServer(protocol, runtime);
    globalThis.fetch = async (url, init) => {
      if (!String(url).includes('/_cellucid/dataset?')) return server(url, init);
      asked.push([new URL(url).searchParams.get('name'), init.headers.Authorization]);
      return answer();
    };
    const source = new ViewerHostDataSource(getViewerHostConfig());
    assert.equal(await source.datasetAt('refs/a b.h5ad'), null, 'not connected yet');
    assert.equal(await source.initialize(), true);
    return source;
  };
  const notebook = await connect('jupyter');
  assert.equal(await notebook.datasetAt('refs/a b.h5ad'), null);
  assert.deepEqual(asked, []);
  notebook.disconnect();

  const server = await connect('cellucid-mcp');
  t.after(() => server.disconnect());
  const json = value => () => new Response(JSON.stringify(value), { status: 200 });
  for (const said of [{ name: 'refs/a b.h5ad', url: 'http://127.0.0.1:9001' }, { refused: 'There is no file or folder /data/x.' }]) {
    answer = json(said);
    assert.deepEqual(await server.datasetAt('refs/a b.h5ad'), said);
  }
  assert.deepEqual(asked[0], ['refs/a b.h5ad', 'Bearer secret-1']);
  // A package whose server has no such route reads no paths.
  answer = () => new Response('Not found', { status: 404 });
  assert.equal(await server.datasetAt('x.h5ad'), null);
  answer = () => new Response('no', { status: 403 });
  await assert.rejects(server.datasetAt('x.h5ad'), { code: 'viewer-host-http-error' });
  answer = () => new Response('The disk does not answer.', { status: 500, headers: { 'Cellucid-Refusal': 'viewer-fault' } });
  await assert.rejects(server.datasetAt('x.h5ad'), { code: 'server-refusal', message: 'The disk does not answer.' });
  answer = json({ name: 'x.h5ad', url: 'http://127.0.0.1:9001', path: '/home/someone/x.h5ad' });
  await assert.rejects(server.datasetAt('x.h5ad'), { code: 'record-keys' });
  const replay = await connect('cellucid-replay');
  t.after(() => replay.disconnect());
  answer = json({ name: 'x.h5ad', url: 'http://127.0.0.1:9001' });
  assert.equal((await replay.datasetAt('x.h5ad')).name, 'x.h5ad');
});

test('every event the viewer sent in these tests is one the protocol declares', async () => {
  const declared = new Set([...Object.keys(VIEWER_EVENT_FIELDS), ...Object.keys(VIEWER_BINARY_EVENT_HEADER_FIELDS)]);
  const sent = new Set(await Promise.all([...sentEventTypes]));
  assert.ok(sent.size >= 5, `the tests sent events of ${sent.size} types`);
  assert.deepEqual([...sent].filter(type => !declared.has(type)), []);
});

import assert from 'node:assert/strict';
import test from 'node:test';

import { RemoteDataSource } from '../assets/js/data/remote-source.js';
import { isExplainedFailure } from '../assets/js/data/data-source.js';
import { isUnanswered } from '../assets/js/formats/io/byte-source.js';
import { realmHosts } from '../assets/js/formats/io/hosts.js';

/** A server's answer refused for the rule `code`: the refusal's cause names it. */
const refusedFor = code => error => {
  assert.equal(error.code, 'server-answer-contract');
  assert.equal(error.details.cause.code, code);
  return true;
};

function jsonResponse(value, status = 200) {
  return new Response(
    JSON.stringify(value),
    {
      status,
      statusText: status === 404 ? 'Not Found' : 'OK',
      headers: { 'Content-Type': 'application/json' },
    }
  );
}

function anndataHealth(overrides = {}) {
  return {
    status: 'ok',
    type: 'anndata',
    version: '1.2.3',
    format: 'h5ad',
    n_cells: 3,
    n_genes: 2,
    ...overrides,
  };
}

function anndataInfo(overrides = {}) {
  return {
    version: '1.2.3',
    type: 'anndata',
    format: 'h5ad',
    host: '127.0.0.1',
    port: 8765,
    n_cells: 3,
    n_genes: 2,
    runtime: 'python',
    ...overrides,
  };
}

function catalog(entries = [servedAnnDataEntry()]) {
  return { datasets: entries };
}

function installFetch(t, implementation) {
  const originalFetch = globalThis.fetch;
  const requests = [];
  globalThis.fetch = async (input, options = {}) => {
    const url = String(input);
    requests.push({ url, options });
    return implementation(url, options, requests.length);
  };
  t.after(() => {
    globalThis.fetch = originalFetch;
  });
  return requests;
}

function installCanonicalServer(
  t,
  {
    origin = 'http://127.0.0.1:8765',
    health = anndataHealth(),
    info = anndataInfo(),
    listing = catalog(),
  } = {}
) {
  return installFetch(t, url => {
    if (url === `${origin}/_cellucid/health`) return jsonResponse(health);
    if (url === `${origin}/_cellucid/info`) return jsonResponse(info);
    if (url === `${origin}/_cellucid/datasets`) return jsonResponse(listing);
    return jsonResponse({ error: 'not found' }, 404);
  });
}

test('remote connection configuration rejects normalization and retired reconnect controls', async () => {
  const source = new RemoteDataSource();
  const invalidConfigs = [
    null,
    {},
    { url: '127.0.0.1:8765' },
    { url: ' http://127.0.0.1:8765' },
    { url: 'http://127.0.0.1:8765/' },
    { url: 'HTTP://127.0.0.1:8765' },
    { url: 'http://user:secret@127.0.0.1:8765' },
    { url: 'http://127.0.0.1:8765?mode=remote' },
    { url: 'http://127.0.0.1:8765/%252e%252e' },
    { url: 'http://127.0.0.1:8765/nested/%252fdata' },
    { url: 'http://127.0.0.1:8765/nested/%255cdata' },
    { url: 'http://127.0.0.1:8765/nested/%2541' },
    // A connection has no deadline of its own (a busy server answers late).
    { url: 'http://127.0.0.1:8765', timeout: 5000 },
    { url: 'http://127.0.0.1:8765', autoReconnect: true },
  ];
  for (const config of invalidConfigs) {
    await assert.rejects(source.connect(config), TypeError);
  }
});

test('HTTPS pages reject an HTTP remote URL instead of silently upgrading it', async t => {
  const originalWindow = globalThis.window;
  globalThis.window = { location: { protocol: 'https:' } };
  t.after(() => {
    if (originalWindow === undefined) delete globalThis.window;
    else globalThis.window = originalWindow;
  });

  const source = new RemoteDataSource();
  await assert.rejects(
    source.connect({ url: 'http://127.0.0.1:8765' }),
    { code: 'server-url-https-needed' }
  );
});

test('connect adopts one complete server and exact catalog transaction', async t => {
  const requests = installCanonicalServer(t);
  const source = new RemoteDataSource();

  const info = await source.connect({ url: 'http://127.0.0.1:8765' });
  assert.deepEqual(info, anndataInfo());
  assert.equal(Object.isFrozen(info), true);
  assert.equal(source.isConnected(), true);
  assert.deepEqual(
    requests.map(request => request.url),
    [
      'http://127.0.0.1:8765/_cellucid/health',
      'http://127.0.0.1:8765/_cellucid/info',
      'http://127.0.0.1:8765/_cellucid/datasets',
    ]
  );
  assert.ok(requests.every(request => request.options.cache === 'no-store'));
  assert.ok(requests.every(request => request.options.redirect === 'error'));

  await assert.rejects(
    source.getMetadata('undeclared'),
    { code: 'server-no-such-dataset', message: 'This Cellucid server holds no such dataset now; it may have been renamed or taken out.' }
  );
});

function servedAnnDataEntry(overrides = {}) {
  return {
    id: 'cells',
    name: 'Cells',
    anndata: {
      file: {
        url: '_cellucid/anndata/cells.h5ad',
        kind: 'h5ad',
        layout: 'file',
        size: 1024,
        etag: '"400-1"',
      },
      defaults: { knn: 'connectivities', normalizeEmbeddings: true },
    },
    ...overrides,
  };
}

function installAnnDataServer(t, { entries = [servedAnnDataEntry()] } = {}) {
  return installFetch(t, url => {
    if (url.endsWith('/_cellucid/health')) {
      return jsonResponse(anndataHealth());
    }
    if (url.endsWith('/_cellucid/info')) {
      return jsonResponse(anndataInfo());
    }
    if (url.endsWith('/_cellucid/datasets')) {
      return jsonResponse(catalog(entries));
    }
    return jsonResponse({}, 404);
  });
}

test('connect accepts the exact current AnnData health, info and catalog', async t => {
  installAnnDataServer(t);
  const source = new RemoteDataSource();
  await source.connect({ url: 'http://127.0.0.1:8765' });
  assert.equal(source.isConnected(), true);
  assert.equal(source.getConnectionInfo().serverInfo.type, 'anndata');
  // The store is opened when its metadata is first asked for.
  assert.equal(source.getAnnDataSource(), null);
  assert.throws(() => source.getBaseUrl('cells'), { code: 'server-dataset-not-open' });
  source.disconnect();
  assert.equal(source.getAnnDataSource(), null);
});

test('an AnnData catalog entry is closed and checked before anything is read', async t => {
  const cases = [
    ['no store', [{ id: 'cells', name: 'Cells' }], 'record-keys'],
    ['a prepared-export directory', [{ ...servedAnnDataEntry(), path: '/' }], 'record-keys'],
    ['two datasets', [servedAnnDataEntry(), servedAnnDataEntry({ id: 'other' })], 'server-one-dataset'],
    ['store outside the route', [servedAnnDataEntry({
      anndata: { file: { url: '/etc/passwd', kind: 'h5ad', layout: 'file', size: 1, etag: '"1"' }, defaults: {} },
    })], 'served-file-route'],
    ['a folder without its slash', [servedAnnDataEntry({
      anndata: { file: { url: '_cellucid/anndata/cells.zarr', kind: 'zarr', layout: 'folder' }, defaults: {} },
    })], 'served-file-name'],
    ['a sized folder', [servedAnnDataEntry({
      anndata: { file: { url: '_cellucid/anndata/cells.zarr/', kind: 'zarr', layout: 'folder', size: 3 }, defaults: {} },
    })], 'record-keys'],
    ['an h5ad in a zip', [servedAnnDataEntry({
      anndata: { file: { url: '_cellucid/anndata/cells.zip', kind: 'h5ad', layout: 'zip', size: 3, etag: '"3"' }, defaults: {} },
    })], 'served-file-format'],
    ['an unknown launch default', [servedAnnDataEntry({
      anndata: { file: servedAnnDataEntry().anndata.file, defaults: { knnKey: 'connectivities' } },
    })], 'served-defaults'],
    ['the expression in the panel vocabulary', [servedAnnDataEntry({
      anndata: { file: servedAnnDataEntry().anndata.file, defaults: { expression: 'raw' } },
    })], 'served-defaults'],
  ];
  for (const [label, entries, code] of cases) {
    await t.test(label, async t => {
      installAnnDataServer(t, { entries });
      const source = new RemoteDataSource();
      await assert.rejects(source.connect({ url: 'http://127.0.0.1:8765' }), refusedFor(code));
      assert.equal(source.isConnected(), false);
    });
  }
});

test('health, info, and catalog schemas are closed and cross-checked', async t => {
  const cases = [
    {
      label: 'health extra field',
      health: anndataHealth({ message: 'fine' }),
      info: anndataInfo(),
      listing: catalog(),
      code: 'record-keys',
    },
    {
      label: 'health noncanonical status',
      health: anndataHealth({ status: 'healthy' }),
      info: anndataInfo(),
      listing: catalog(),
      code: 'server-health-status',
    },
    {
      label: 'health of another type',
      health: anndataHealth({ type: 'prepared' }),
      info: anndataInfo(),
      listing: catalog(),
      code: 'server-health-type',
    },
    {
      label: 'the retired prepared-export server',
      health: { status: 'ok', type: 'exported', version: '1.2.3' },
      info: anndataInfo(),
      listing: catalog(),
      code: 'record-keys',
    },
    {
      label: 'server info version mismatch',
      health: anndataHealth(),
      info: anndataInfo({ version: '9.9.9' }),
      listing: catalog(),
      code: 'server-versions-differ',
    },
    {
      label: 'health and info describe different stores',
      health: anndataHealth(),
      info: anndataInfo({ n_cells: 4 }),
      listing: catalog(),
      code: 'server-datasets-differ',
    },
    {
      label: 'empty catalog',
      health: anndataHealth(),
      info: anndataInfo(),
      listing: catalog([]),
      code: 'server-one-dataset',
    },
  ];

  let activeCase = cases[0];
  installFetch(t, url => {
    if (url.endsWith('/_cellucid/health')) {
      return jsonResponse(activeCase.health);
    }
    if (url.endsWith('/_cellucid/info')) {
      return jsonResponse(activeCase.info);
    }
    if (url.endsWith('/_cellucid/datasets')) {
      return jsonResponse(activeCase.listing);
    }
    return jsonResponse({}, 404);
  });

  for (const candidate of cases) {
    activeCase = candidate;
    const source = new RemoteDataSource();
    await assert.rejects(
      source.connect({ url: 'http://127.0.0.1:8765' }),
      refusedFor(candidate.code),
      candidate.label
    );
    assert.equal(source.isConnected(), false, candidate.label);
    assert.equal(source.getConnectionInfo().url, null, candidate.label);
  }
});

test('a failed replacement connection preserves the previous complete connection', async t => {
  installFetch(t, url => {
    if (url.startsWith('http://first.test')) {
      if (url.endsWith('/_cellucid/health')) {
        return jsonResponse(anndataHealth());
      }
      if (url.endsWith('/_cellucid/info')) {
        return jsonResponse(anndataInfo());
      }
      if (url.endsWith('/_cellucid/datasets')) {
        return jsonResponse(catalog());
      }
    }
    if (url === 'http://second.test/_cellucid/health') {
      return jsonResponse(anndataHealth({ status: 'not-ok' }));
    }
    return jsonResponse({}, 404);
  });

  const source = new RemoteDataSource();
  await source.connect({ url: 'http://first.test' });
  await assert.rejects(
    source.connect({ url: 'http://second.test' }),
    { code: 'server-answer-contract' }
  );
  assert.equal(source.isConnected(), true);
  assert.equal(source.getConnectionInfo().url, 'http://first.test');
  assert.equal(source.getConnectionInfo().serverInfo.type, 'anndata');
});

test('remote JSON endpoints require exact HTTP and media-type success', async t => {
  let responseMode = 'status';
  installFetch(t, url => {
    if (!url.endsWith('/_cellucid/health')) return jsonResponse({}, 404);
    if (responseMode === 'status') {
      return new Response(JSON.stringify(anndataHealth()), {
        status: 201,
        headers: { 'Content-Type': 'application/json' },
      });
    }
    return new Response(JSON.stringify(anndataHealth()), {
      status: 200,
      headers: { 'Content-Type': 'text/plain' },
    });
  });

  const statusSource = new RemoteDataSource();
  await assert.rejects(
    statusSource.connect({ url: 'http://127.0.0.1:8765' }),
    { code: 'server-http-error' }
  );
  responseMode = 'content-type';
  const mediaSource = new RemoteDataSource();
  // A health answer that is not JSON is no Cellucid server's: refused as
  // that, the exact media-type failure kept as its cause.
  await assert.rejects(
    mediaSource.connect({ url: 'http://127.0.0.1:8765' }),
    error => error.code === 'server-not-cellucid' && error.details.cause.code === 'server-content-type'
  );
});

test('an address that answers but is no Cellucid server says so, and how to open a folder there', async t => {
  // A static web host serving a folder of datasets: its health endpoint is
  // not there, or the address answers with a web page.
  for (const answer of [
    () => new Response('Not Found', { status: 404, headers: { 'Content-Type': 'text/plain' } }),
    () => new Response('<html>files</html>', { status: 200, headers: { 'Content-Type': 'text/html' } }),
  ]) {
    installFetch(t, () => answer());
    const source = new RemoteDataSource();
    await assert.rejects(
      source.connect({ url: 'http://127.0.0.1:8000/atlas' }),
      error => error.code === 'server-not-cellucid' && isExplainedFailure(error)
    );
    assert.equal(source.isConnected(), false);
  }
  // A refusal of access and a server's own failure stay what they are.
  for (const status of [403, 503]) {
    installFetch(t, () => new Response('x', { status, headers: { 'Content-Type': 'text/plain' } }));
    await assert.rejects(
      new RemoteDataSource().connect({ url: 'http://127.0.0.1:8000' }),
      error => !isExplainedFailure(error) && error.details.status === status
    );
  }
});

function streamingResponse(chunks, { failure = null, signal = null } = {}) {
  const encoder = new TextEncoder();
  return new Response(
    new ReadableStream({
      start(controller) {
        for (const chunk of chunks) {
          controller.enqueue(encoder.encode(chunk));
        }
        if (failure === 'hang') {
          // A body still arriving ends with its request, as fetch's does.
          signal?.addEventListener('abort', () => controller.error(signal.reason), { once: true });
          return;
        }
        if (failure === null) {
          controller.close();
        } else {
          controller.error(failure);
        }
      },
    }),
    { status: 200, headers: { 'Content-Type': 'application/json' } }
  );
}

test('a remote body failure is reported by its own cause, never as bad JSON', async t => {
  // A response body can fail in ways that are not the server sending malformed
  // data: the reader can be canceled, the connection can drop mid-transfer, or
  // the payload can be refused for exceeding its ceiling. Reporting all of them
  // as "must contain valid JSON" tells the user the server is broken when it is
  // not, and hides their own cancellation entirely.
  const cases = [
    {
      name: 'malformed JSON is the only INVALID_FORMAT',
      failure: null,
      chunks: ['{"status": "ok",'],
      expect: { code: 'server-answer-json' },
    },
    {
      name: 'a dropped transfer is a network error',
      failure: new TypeError('network connection was lost'),
      chunks: ['{"status": '],
      expect: { code: 'server-request-failed' },
    },
    {
      // The connection closed while the body arrives (the transport reads
      // it, under the connection's own signal).
      name: 'a cancelled read stays a cancellation',
      failure: 'hang',
      chunks: ['{"status": '],
      expect: { name: 'AbortError', kind: 'closed' },
    },
  ];

  for (const testCase of cases) {
    await t.test(testCase.name, async subTest => {
      let answered;
      const asked = new Promise(resolve => {
        answered = resolve;
      });
      installFetch(subTest, (url, options) => {
        if (!url.endsWith('/_cellucid/health')) {
          return jsonResponse({}, 404);
        }
        answered();
        return streamingResponse(testCase.chunks, {
          failure: testCase.failure,
          signal: options.signal ?? null,
        });
      });
      const source = new RemoteDataSource();
      const connecting = source.connect({ url: 'http://127.0.0.1:8765' });
      if (testCase.failure === 'hang') {
        await asked;
        source.disconnect();
      }
      await assert.rejects(connecting, testCase.expect);
    });
  }
});

test('a server is asked through the one transport: its host\'s book hears it, and no answer is failed as one', async t => {
  installCanonicalServer(t, { origin: 'http://127.0.0.1:8781' });
  const source = new RemoteDataSource();
  await source.connect({ url: 'http://127.0.0.1:8781' });
  assert.equal(realmHosts.answeredBefore('http://127.0.0.1:8781/_cellucid/health'), true, 'counted in the book of hosts');
  source.disconnect();

  // No answer: the transport's failure with its host under the network
  // error, never the browser's bare TypeError (read as Cellucid's own fault).
  installFetch(t, () => {
    throw new TypeError('Failed to fetch');
  });
  await assert.rejects(
    new RemoteDataSource().connect({ url: 'http://127.0.0.1:8782' }),
    error => error.code === 'server-request-failed' && isUnanswered(error.details.cause) && error.details.cause.details.host === '127.0.0.1:8782'
  );
});

test('disconnected dataset operations fail instead of reporting empty success', async () => {
  const source = new RemoteDataSource();
  await assert.rejects(source.listDatasets(), { code: 'server-not-connected' });
  await assert.rejects(source.hasDataset('cells'), { code: 'server-not-connected' });
  await assert.rejects(source.getMetadata('cells'), { code: 'server-not-connected' });
  assert.throws(() => source.getBaseUrl('cells'), { code: 'server-not-connected' });
});

test('a remote server is read over HTTP alone: no update socket is advertised or held', async t => {
  installCanonicalServer(t, {
    info: anndataInfo({ ws_port: 9876 }),
  });
  const source = new RemoteDataSource();
  await assert.rejects(
    source.connect({ url: 'http://127.0.0.1:8765' }),
    { code: 'server-answer-contract' }
  );
  for (const method of ['onMessage', 'offMessage', 'sendMessage', 'onConnectionLost', 'offConnectionLost']) {
    assert.equal(method in source, false, `${method} is not part of the remote source`);
  }
});

/**
 * Every dataset opened from a link (`LinkDataSource`): one AnnData file, a
 * Zarr store folder, or a dataset catalog folder (`datasets.json` and the
 * AnnData files it lists), opened as a complete candidate before the open
 * link is replaced.
 */
import './helpers/anndata-reader-in-process.mjs';
import assert from 'node:assert/strict';
import test from 'node:test';

import { getNotificationCenter } from '../assets/js/app/notification-center.js';
import { DataSourceManager } from '../assets/js/data/data-source-manager.js';
import { DataSourceErrorKind } from '../assets/js/data/data-source.js';
import { BYTE_SOURCE_FAILURES, ByteSourceError } from '../assets/js/formats/io/byte-source.js';
import { LinkDataSource, readerSourceOfLink } from '../assets/js/data/link-source.js';
import { parseGitHubPath } from '../assets/js/data/sources/providers/github.js';
import { serveFixtureHost } from './helpers/fixture-web-host.mjs';

const GITHUB = 'https://raw.githubusercontent.com/owner/repo/HEAD/exports/';
const WEB = 'https://data.example.org/anndata/';
const FIXTURES = new URL('./fixtures/cellucid-ready/', import.meta.url);
const SESSION_SHA = 'c'.repeat(64);

function jsonResponse(value, status = 200) {
  return new Response(
    status === 204 ? null : JSON.stringify(value),
    {
      status,
      statusText: status === 404 ? 'Not Found' : 'OK',
      headers: { 'Content-Type': 'application/json' },
    }
  );
}

function installFetch(t, implementation) {
  const originalFetch = globalThis.fetch;
  const requested = [];
  globalThis.fetch = async (input, init) => {
    const url = String(input);
    requested.push(url);
    return implementation(url, requested.length, init);
  };
  t.after(() => {
    globalThis.fetch = originalFetch;
  });
  return requested;
}

function silenceNotifications(t) {
  const notifications = getNotificationCenter();
  const original = {
    loading: notifications.loading,
    complete: notifications.complete,
    fail: notifications.fail,
  };
  notifications.loading = () => 'link-contract-test';
  notifications.complete = () => {};
  notifications.fail = () => {};
  const { log, warn } = console;
  console.log = () => {};
  console.warn = () => {};
  t.after(() => {
    notifications.loading = original.loading;
    notifications.complete = original.complete;
    notifications.fail = original.fail;
    console.log = log;
    console.warn = warn;
  });
}

function catalog(datasets = [{ id: 'tiny-ready', path: 'ready.zarr/' }]) {
  return { schema: 2, default: datasets[0].id, datasets };
}

function serveCatalog(t, prefix, value = catalog()) {
  return serveFixtureHost(t, {
    prefix,
    root: FIXTURES,
    files: new Map([['datasets.json', JSON.stringify(value)]]),
  });
}

test('GitHub repository inputs select one deterministic branch and path', () => {
  // Without @branch: HEAD, the repository's default branch as GitHub's
  // content hosts resolve it, with no request.
  assert.deepEqual(
    parseGitHubPath('owner/repo/exports'),
    {
      owner: 'owner',
      repo: 'repo',
      branch: 'HEAD',
      path: 'exports',
    }
  );
  assert.deepEqual(
    parseGitHubPath('owner/repo@release/exports/nested'),
    {
      owner: 'owner',
      repo: 'repo',
      branch: 'release',
      path: 'exports/nested',
    }
  );
  assert.deepEqual(
    parseGitHubPath(
      'https://github.com/owner/repo/tree/release/exports'
    ),
    {
      owner: 'owner',
      repo: 'repo',
      branch: 'release',
      path: 'exports',
    }
  );
  assert.deepEqual(
    parseGitHubPath(
      'https://raw.githubusercontent.com/owner/repo/release/exports/'
    ),
    {
      owner: 'owner',
      repo: 'repo',
      branch: 'release',
      path: 'exports',
    }
  );
  assert.deepEqual(
    parseGitHubPath(
      'owner/repo/cell%20atlas/%E7%BB%86%E8%83%9E'
    ),
    {
      owner: 'owner',
      repo: 'repo',
      branch: 'HEAD',
      path: 'cell atlas/细胞',
    }
  );

  assert.equal(
    parseGitHubPath('https://example.test/owner/repo/exports'),
    null
  );
  // A link to a catalog's datasets.json opens its folder.
  assert.deepEqual(
    parseGitHubPath(
      'https://github.com/owner/repo/blob/release/exports/datasets.json'
    ),
    { owner: 'owner', repo: 'repo', branch: 'release', path: 'exports' }
  );
  assert.equal(parseGitHubPath('owner/repo@../exports'), null);
  for (const nestedEncoding of [
    'owner/repo/%252e%252e/escape',
    'owner/repo/nested/%252fescape',
    'owner/repo/nested/%255cescape',
    'owner/repo/nested/%2541',
    'https://github.com/owner/repo/tree/main/%252e%252e/escape',
  ]) {
    assert.equal(
      parseGitHubPath(nestedEncoding),
      null,
      nestedEncoding,
    );
  }
});

test('GitHub connect never probes branches or reinterprets path segments', async t => {
  silenceNotifications(t);
  const requested = installFetch(
    t,
    () => jsonResponse({}, 404)
  );
  const source = new LinkDataSource();

  // Nothing of the repository answers (moved, deleted or private): the link's refusal, not a folder without a catalog.
  await assert.rejects(source.connect('owner/repo/master/exports'), error => {
    assert.equal(error.code, 'github-no-such-item');
    assert.equal(error.details.explained, true);
    assert.match(error.message, /^owner\/repo was not found at github\.com \(HTTP 404\)\./);
    return true;
  });
  assert.deepEqual(requested, [
    'https://raw.githubusercontent.com/owner/repo/HEAD/master/exports/datasets.json',
    // What is below the folder, asked once at the ref the link names.
    'https://api.github.com/repos/owner/repo/git/trees/HEAD?recursive=1',
  ]);
});

test('a GitHub folder without a catalog names the catalogs and stores below it, listed with one request', async t => {
  silenceNotifications(t);
  const tree = [
    { path: 'README.md', type: 'blob' },
    { path: 'datasets', type: 'tree' },
    { path: 'datasets/datasets.json', type: 'blob' },
    { path: 'datasets/pancreas.zarr', type: 'tree' },
    { path: 'datasets/pancreas.zarr/.zmetadata', type: 'blob' },
    { path: 'datasets/pancreas.zarr/obsm/X_umap.zarr', type: 'tree' },
    { path: 'stores', type: 'tree' },
    { path: 'stores/lung.zarr', type: 'tree' },
    { path: 'stores/lung.zarr/.zmetadata', type: 'blob' },
    { path: 'atlases/v2/datasets.json', type: 'blob' },
  ];
  let apiAnswers = true;
  let truncated = false;
  const requested = installFetch(t, url => (
    !url.startsWith('https://api.github.com/') ? jsonResponse({}, 404)
      : apiAnswers ? jsonResponse({ sha: 'x', tree, truncated }) : jsonResponse({ message: 'API rate limit exceeded' }, 403)
  ));
  let words = '';
  const elsewhereOf = async connecting => {
    let said = null;
    await assert.rejects(connecting, error => {
      assert.equal(error.kind, DataSourceErrorKind.NOT_FOUND);
      said = error.details.elsewhere;
      words = error.message;
      return true;
    });
    return said;
  };

  assert.deepEqual(await elsewhereOf(new LinkDataSource().connect('https://github.com/owner/repo')), {
    catalogs: ['owner/repo/atlases/v2', 'owner/repo/datasets'],
    stores: ['owner/repo/stores/lung.zarr'],
    partial: false,
  });
  assert.deepEqual(requested, [
    'https://raw.githubusercontent.com/owner/repo/HEAD/datasets.json',
    'https://api.github.com/repos/owner/repo/git/trees/HEAD?recursive=1',
  ]);

  // Below a folder only, on the ref the link names.
  requested.length = 0;
  assert.deepEqual(await elsewhereOf(new LinkDataSource().connect('owner/repo@v2/stores')), {
    catalogs: [],
    stores: ['owner/repo@v2/stores/lung.zarr'],
    partial: false,
  });
  assert.equal(requested[1], 'https://api.github.com/repos/owner/repo/git/trees/v2?recursive=1');

  // A repository of many stores whose tree GitHub cut short: the refusal keeps every link found and that there
  // may be more, and its words name a few, however many there are.
  const whole = words.length;
  truncated = true;
  tree.push(...Array.from({ length: 60 }, (_, i) => ({ path: `stores/s${i}.zarr`, type: 'tree' })));
  const cut = await elsewhereOf(new LinkDataSource().connect('owner/repo@v2/stores'));
  assert.equal(cut.stores.length, 61);
  assert.equal(cut.partial, true);
  assert.equal([...cut.stores].filter(link => words.includes(link)).length, 3);
  assert.ok(words.length < whole + 300, words);

  // GitHub's API not answering (its hourly limit) leaves the refusal as it is, with nothing below named.
  apiAnswers = false;
  assert.equal(await elsewhereOf(new LinkDataSource().connect('owner/repo')), null);
});

test('a linked catalog lists its files from their metadata and opens the one chosen', async t => {
  silenceNotifications(t);
  serveCatalog(t, GITHUB, catalog([{
    id: 'tiny-ready',
    path: 'ready.zarr/',
    session: { path: 'tiny-ready.cellucid-session', bytes: 9, sha256: SESSION_SHA },
  }]));
  const source = new LinkDataSource();
  const connection = await source.connect('owner/repo/exports');
  assert.equal(connection.defaultDatasetId, 'tiny-ready');
  assert.deepEqual(connection.datasets, [{
    id: 'tiny-ready',
    name: 'Tiny ready dataset',
    description: 'Six cells written for the Cellucid web contract tests.',
    stats: { n_cells: 6, n_genes: 3 },
  }]);
  assert.equal(await source.isAvailable(), true);
  assert.equal(source.getConnectionInfo().baseUrl, GITHUB);
  assert.equal(source.getAnnDataSource('tiny-ready'), null, 'listing opens nothing');
  assert.throws(() => source.getBaseUrl('tiny-ready'), { code: 'link-dataset-not-open' });
  const metadata = await source.getMetadata('tiny-ready');
  assert.equal(metadata.name, 'Tiny ready dataset');
  assert.equal(source.getBaseUrl('tiny-ready'), 'anndata://tiny-ready/');
  assert.equal(source.getAnnDataSource('tiny-ready').getType(), 'anndata');
  assert.equal(source.getAnnDataSource('tiny-ready').format, 'zarr');
  assert.deepEqual(source.getStateDescriptor('tiny-ready'), {
    sessionUrl: `${GITHUB}tiny-ready.cellucid-session`,
    sessionBytes: 9,
    sessionSha256: SESSION_SHA,
  });
  await assert.rejects(source.getMetadata('other'), {
    code: 'link-no-such-dataset', message: 'gh:owner/repo/exports holds no such dataset now; it may have been renamed or taken out.',
  });
  source.disconnect();
  assert.equal(await source.isAvailable(), false);
  assert.equal(source.getAnnDataSource('tiny-ready'), null);
});

test('a linked catalog of several that names no default is listed as its entries say and names none; read beside the shown dataset it asks for one of its files', async t => {
  silenceNotifications(t);
  serveCatalog(t, GITHUB, {
    schema: 2,
    datasets: [
      { id: 'tiny-ready', path: 'ready.zarr/', cells: 6, dimensions: [2] },
      { id: 'packed', path: 'ready.zarr.zip', cells: 6, dimensions: [2] },
    ],
  });
  const source = new LinkDataSource();
  const connection = await source.connect('owner/repo/exports');
  assert.deepEqual([connection.defaultDatasetId, source.getConnectionInfo().defaultDatasetId], [null, null]);
  assert.deepEqual(connection.datasets.map(({ id, stats, dimensions }) => [id, stats.n_cells, dimensions]), [['tiny-ready', 6, [2]], ['packed', 6, [2]]]);
  source.disconnect();
  await assert.rejects(readerSourceOfLink('owner/repo/exports'), { code: 'catalog-names-no-default' });
  assert.equal((await readerSourceOfLink('owner/repo/exports', { datasetId: 'tiny-ready' })).datasetId, 'tiny-ready');
});

test('a linked catalog without a schema is refused with what a catalog must hold', async t => {
  silenceNotifications(t);
  installFetch(t, url => (url.endsWith('/datasets.json')
    ? jsonResponse({ default: 'first', datasets: [{ id: 'first', path: 'first.h5ad' }] })
    : jsonResponse({}, 404)));
  const source = new LinkDataSource();
  await assert.rejects(source.connect('owner/repo/catalog'), { code: 'catalog-keys' });
  assert.equal(await source.isAvailable(), false);
});

test('a folder whose host answers with a web page is not said to hold no catalog: the page may ask to sign in', async t => {
  silenceNotifications(t);
  installFetch(t, () => new Response('<!doctype html><title>Sign in</title>', { status: 200, headers: { 'Content-Type': 'text/html' } }));
  await assert.rejects(new LinkDataSource().connect('https://data.example.org/atlas/'), error => {
    assert.equal(error.code, 'link-not-a-catalog');
    assert.match(error.message, /^data\.example\.org answered with a web page instead of datasets\.json: a sign-in page.* Link to the folder that holds datasets\.json/);
    return true;
  });
});

test('one linked file is its dataset, under the id it states', async t => {
  silenceNotifications(t);
  serveFixtureHost(t, { prefix: WEB, root: FIXTURES });
  const source = new LinkDataSource();
  const connection = await source.connect(`${WEB}ready.h5ad`);
  assert.equal(connection.defaultDatasetId, 'tiny-ready');
  assert.equal(connection.datasets[0].id, 'tiny-ready', 'uns[\'cellucid\'][\'id\'] over the link\'s id');
  assert.equal(connection.datasets[0].name, 'Tiny ready dataset');
  assert.equal(source.getBaseUrl('tiny-ready'), 'anndata://tiny-ready/');
  assert.equal(source.getStateDescriptor('tiny-ready'), null, 'one file names no default view');
  source.disconnect();
});

test('a network failure is what the transport labeled one, never a message that names "fetch" or "network"', async t => {
  silenceNotifications(t);
  serveFixtureHost(t, { prefix: WEB, root: FIXTURES });
  const kindOf = async thrown => {
    const source = new LinkDataSource();
    // The opening's reads fail with `thrown` once the file was found.
    source._load = async () => {
      throw thrown;
    };
    try {
      await source.connect(`${WEB}ready.h5ad`);
    } catch (error) {
      return error.kind ?? null;
    }
    assert.fail('the opening failed');
  };
  // A request the one transport says got no answer: a network failure.
  const unanswered = new ByteSourceError(BYTE_SOURCE_FAILURES.NETWORK, `${WEB}ready.h5ad: no answer.`, { url: `${WEB}ready.h5ad`, phase: 'answer' });
  assert.equal(await kindOf(unanswered), DataSourceErrorKind.NETWORK_ERROR);
  // A body cut short was answered; a reader's own TypeError naming "network" is not the network.
  assert.notEqual(await kindOf(new ByteSourceError(BYTE_SOURCE_FAILURES.NETWORK, 'cut short', { phase: 'body' })), DataSourceErrorKind.NETWORK_ERROR);
  assert.notEqual(await kindOf(new TypeError('Cannot read properties of undefined (reading \'network\')')), DataSourceErrorKind.NETWORK_ERROR);
  assert.notEqual(await kindOf(new TypeError('Failed to fetch the obs column: not a dataframe')), DataSourceErrorKind.NETWORK_ERROR);
});

test('a link opened again asks its host again: the version it opens is the host\'s now, never an earlier opening\'s', async t => {
  silenceNotifications(t);
  const { requests } = serveFixtureHost(t, { prefix: WEB, root: FIXTURES });
  // The host's validators, which a rewrite of the file changes.
  let modified = 'Mon, 26 Oct 2026 10:00:00 GMT';
  const served = globalThis.fetch;
  globalThis.fetch = async (input, init) => {
    const response = await served(input, init);
    const headers = new Headers(response.headers);
    headers.set('Last-Modified', modified);
    return new Response(response.body, { status: response.status, headers });
  };
  const open = async () => {
    const source = new LinkDataSource();
    await source.connect(`${WEB}ready.h5ad`);
    source.disconnect();
  };
  await open();
  const probes = () => requests.filter(request => request.method === 'HEAD').length;
  const first = probes();
  await open();
  assert.equal(probes(), first + 1, 'opened again, the file is probed again');
  // Rewritten on the host: the next opening's probe reads its new version.
  modified = 'Tue, 27 Oct 2026 10:00:00 GMT';
  await open();
  assert.equal(probes(), first + 2);
});

test('a linked Zarr store folder and a zipped one open in place', async t => {
  silenceNotifications(t);
  serveFixtureHost(t, { prefix: WEB, root: FIXTURES });
  for (const path of ['ready.zarr/', 'ready.zarr.zip']) {
    const source = new LinkDataSource();
    const connection = await source.connect(`${WEB}${path}`);
    assert.equal(connection.datasets[0].id, 'tiny-ready', path);
    assert.equal(source.getBaseUrl('tiny-ready'), 'anndata://tiny-ready/', path);
    source.disconnect();
  }
});

test('a linked dataset read again with other cells stays the dataset it was: its id, its name, its address', async t => {
  silenceNotifications(t);
  serveFixtureHost(t, { prefix: WEB, root: new URL('./fixtures/', import.meta.url) });
  // Files that state an id and a name of their own, and files that state neither and go by their link's.
  for (const [path, k] of [['cellucid-ready/ready.h5ad', 4], ['cellucid-ready/ready.zarr/', 4], ['gene-read/cellxgene-shaped.h5ad', 60], ['gene-read/cellxgene-shaped.zarr.zip', 60]]) {
    const source = new LinkDataSource();
    const { datasets: [{ id, name }] } = await source.connect(`${WEB}${path}`);
    const file = source.getAnnDataSource(id);
    const everyCell = file.getCellIdentity().n;
    for (const [cellSubset, cells] of [[{ mode: 'subsample', method: 'uniform', k, seed: 1 }, k], [{ mode: 'all' }, everyCell]]) {
      const { metadata } = await file.reopenCells({ cellSubset });
      assert.deepEqual([metadata.id, metadata.name, metadata.stats.n_cells], [id, name, cells], path);
      // The link, which holds the id of the first opening, still finds it.
      assert.equal(source.getBaseUrl(id), `anndata://${id}/`, path);
    }
    source.disconnect();
  }
});

test('a failed reconnect preserves the adopted link', async t => {
  silenceNotifications(t);
  serveCatalog(t, GITHUB);
  const source = new LinkDataSource();
  await source.connect('owner/repo/exports');
  const originalInfo = source.getConnectionInfo();
  const originalDatasets = await source.listDatasets();
  await assert.rejects(
    source.connect('other/repository/exports'),
    { code: 'github-no-such-item' }
  );
  assert.equal(await source.isAvailable(), true);
  assert.deepEqual(source.getConnectionInfo(), originalInfo);
  assert.strictEqual(await source.listDatasets(), originalDatasets);
});

test('disconnect aborts an in-flight link before it can adopt', async t => {
  silenceNotifications(t);
  let catalogSignal = null;
  let releaseCatalog;
  let markCatalogStarted;
  const catalogStarted = new Promise(resolve => {
    markCatalogStarted = resolve;
  });
  const catalogResponse = new Promise(resolve => {
    releaseCatalog = resolve;
  });
  installFetch(t, (url, _count, init = {}) => {
    if (url.endsWith('/datasets.json')) {
      catalogSignal = init.signal ?? null;
      markCatalogStarted();
      return catalogResponse;
    }
    return jsonResponse({}, 404);
  });
  const source = new LinkDataSource();
  const pendingConnect = source.connect('owner/repo/exports');
  await catalogStarted;
  source.disconnect();
  assert.ok(catalogSignal instanceof AbortSignal);
  assert.equal(catalogSignal.aborted, true);
  releaseCatalog(jsonResponse(catalog()));
  await assert.rejects(pendingConnect, { name: 'AbortError', kind: 'closed' });
  assert.equal(await source.isAvailable(), false);
  assert.deepEqual(await source.listDatasets(), []);
});

test('a linked catalog lists what it can read and holds the rest; a refresh asks for the rest alone', async t => {
  silenceNotifications(t);
  const host = serveCatalog(t, GITHUB, {
    ...catalog([{ id: 'unreadable', path: 'missing.h5ad' }, { id: 'tiny-ready', path: 'ready.zarr/' }]), default: 'unreadable',
  });
  const source = new LinkDataSource();
  const connection = await source.connect('owner/repo/exports');
  assert.deepEqual(connection.datasets.map(each => each.id), ['tiny-ready']);
  assert.deepEqual(connection.unlisted.map(each => [each.id, each.error.code]), [['unreadable', 'host-no-such-file']]);
  assert.deepEqual(source.unlistedDatasets(), connection.unlisted);
  // An address of one of its datasets names it, as of any catalog of several.
  assert.equal(source.getConnectionInfo().datasetsCount, 2);
  // A link naming the unreadable one is told why its file cannot be read, not that the link holds no such dataset.
  assert.equal(await source.hasDataset('unreadable'), true);
  await assert.rejects(source.getMetadata('unreadable'), { code: 'github-no-such-item' });
  assert.equal(await source.hasDataset('nowhere'), false);
  await assert.rejects(source.getMetadata('nowhere'), { code: 'link-no-such-dataset' });

  await source.getMetadata('tiny-ready');
  source.getBaseUrl('tiny-ready');
  const shown = source.getAnnDataSource('tiny-ready');
  const asked = host.requests.length;
  await source.refresh();
  const again = host.requests.slice(asked).map(request => request.url.slice(GITHUB.length));
  assert.ok(again.length > 0);
  assert.deepEqual([...new Set(again)], ['missing.h5ad']);
  assert.deepEqual((await source.listDatasets()).map(each => each.id), ['tiny-ready']);
  assert.strictEqual(source.getAnnDataSource('tiny-ready'), shown);
  source.releaseExcept(new Set());
  assert.equal(source.getAnnDataSource('tiny-ready'), null);
  source.disconnect();
});

test('an unconnected link has nothing to refresh and does not fail a reload', async () => {
  const manager = new DataSourceManager();
  manager.registerSource('link', new LinkDataSource());
  const results = await manager.getAllDatasets({ refresh: true });
  assert.deepEqual(results, []);
});


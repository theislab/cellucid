/**
 * A served AnnData store: what `cellucid serve`, `serve_anndata()` and
 * `show_anndata()` declare in `_cellucid/datasets` is read in place by the
 * browser's AnnData reader -- an `.h5ad` and a zipped Zarr store with range
 * requests, a Zarr store folder key by key -- under the server's dataset id
 * and name, with the server's launch defaults, by the remote source and by
 * the notebook bridge alike. The server here answers exactly as the Python
 * server does (`cellucid.anndata_server`): `206` with `Content-Range` for a
 * range, `HEAD` with the length, 404 for an absent Zarr key, every file's
 * bytes with the `ETag` the dataset list states for it (its version).
 */
import './helpers/anndata-reader-in-process.mjs';
import assert from 'node:assert/strict';
import test from 'node:test';

import { getNotificationCenter } from '../assets/js/app/notification-center.js';
import { RemoteDataSource } from '../assets/js/data/remote-source.js';
import { ViewerHostDataSource } from '../assets/js/data/viewer-host-source.js';
import { requireServedAnnData, servedReaderSource, servedStoreKey } from '../assets/js/data/served-anndata.js';
import { storeIdentityOf } from '../assets/js/data/sources/store-identity.js';
import { persistsAcrossVisits } from '../assets/js/formats/io/identity.js';
import { rangeCacheKey } from '../assets/js/formats/io/range-cache.js';
import { lastSocket } from './helpers/fake-host-socket.mjs';
import { SERVER, coldPageCache, installServer, servedStore } from './helpers/served-anndata-server.mjs';

function silenceNotifications(t) {
  const notifications = getNotificationCenter();
  const names = ['startDownload', 'updateDownload', 'completeDownload', 'failDownload', 'dismissDownload', 'warning', 'error', 'info', 'loading', 'complete', 'fail', 'dismiss'];
  const originals = new Map(names.map(name => [name, notifications[name]]));
  for (const name of names) notifications[name] = () => name;
  t.after(() => {
    for (const [name, method] of originals) {
      if (method === undefined) delete notifications[name];
      else notifications[name] = method;
    }
  });
}

/**
 * What a listing of the served store shows, read without opening it: the
 * server's id and name, the store's counts, and nothing open yet (its source
 * refuses an unopened dataset by `notOpen`).
 */
function assertListedUnopened(source, summary, notOpen) {
  assert.deepEqual(summary, {
    id: 'cells',
    name: 'Served cells',
    description: summary.description,
    stats: { n_cells: summary.stats.n_cells, n_genes: summary.stats.n_genes },
  });
  assert.ok(summary.stats.n_cells > 0, 'the store\'s own cell count');
  assert.equal(typeof summary.description, 'string');
  assert.equal(source.getAnnDataSource(), null, 'listing opens nothing');
  assert.throws(() => source.getBaseUrl('cells'), { code: notOpen });
}

function assertOpenedWithServerIdentityAndDefaults(source, metadata, type) {
  assert.equal(metadata.id, 'cells');
  assert.equal(metadata.name, 'Served cells');
  assert.equal(source.getBaseUrl('cells'), 'anndata://cells/');
  assert.equal(source.datasetId, 'cells');
  const annData = source.getAnnDataSource();
  assert.equal(annData.getType(), 'anndata');
  assert.equal(annData.format, type);
  const defaults = annData.getAdapter().getMappingCandidates().defaults;
  if (type === 'mtx') {
    assert.deepEqual(defaults.embeddings.defaults['2d'], { key: 'X_umap', columns: [0, 1] });
    return;
  }
  assert.deepEqual(defaults.embeddings.defaults['2d'], { key: 'X_pca', columns: [3, 1] });
  assert.equal(defaults.knn, 'scvi_connectivities');
}

for (const layout of ['file', 'zip', 'folder', 'listed folder']) {
  test(`the remote source reads a served ${layout} in place, as the server names it`, async t => {
    silenceNotifications(t);
    const store = await servedStore(layout);
    const requests = installServer(t, store);
    const source = new RemoteDataSource();
    await source.connect({ url: SERVER });
    const [summary] = await source.listDatasets();
    assertListedUnopened(source, summary, 'server-dataset-not-open');
    // Choosing the dataset opens it, under the listing's id, name and counts.
    const metadata = await source.getMetadata('cells');
    assertOpenedWithServerIdentityAndDefaults(source, metadata, store.type);
    assert.equal(metadata.stats.n_cells, summary.stats.n_cells);
    assert.equal(metadata.stats.n_genes, summary.stats.n_genes);
    assert.equal(metadata.description, summary.description);
    // Only the bytes opening needed were read: ranges of a file, keys of a
    // folder; a listed folder's files are each read once, from the start.
    if (layout === 'listed folder') {
      assert.ok(requests.length > 0);
    } else if (layout === 'folder') {
      assert.ok(requests.every(request => request.method === 'GET'));
      assert.ok(requests.length < store.keys.size, 'a folder is read key by key, not whole');
    } else {
      assert.ok(requests.length > 0);
      assert.ok(
        requests.every(request => /^bytes=\d+-\d+$/.test(request.range ?? '')),
        'a file is only ever read by single byte ranges'
      );
    }
    // The metadata is the store's; asking again does not open it again.
    const count = requests.length;
    assert.equal(await source.getMetadata('cells'), metadata);
    assert.equal(requests.length, count);
    source.disconnect();
    assert.equal(source.getAnnDataSource(), null);
  });
}

test('the notebook bridge reads a served store in place and keeps its channel', async t => {
  silenceNotifications(t);
  const store = await servedStore('file');
  installServer(t, store);
  const previousWindow = globalThis.window;
  globalThis.window = {
    location: new URL(`${SERVER}/?viewer=true&viewerId=viewer-1&viewerToken=secret-1&anndata=true`),
  };
  t.after(() => {
    globalThis.window = previousWindow;
  });
  const source = new ViewerHostDataSource({ serverUrl: SERVER, viewerId: 'viewer-1', viewerToken: 'secret-1' });
  assert.equal(await source.initialize(), true);
  const [summary] = await source.listDatasets();
  assertListedUnopened(source, summary, 'viewer-host-dataset-not-open');
  const metadata = await source.getMetadata('cells');
  assertOpenedWithServerIdentityAndDefaults(source, metadata, 'h5ad');
  assert.equal(metadata.stats.n_cells, summary.stats.n_cells);
  // The viewer channel is the server's.
  assert.equal(source.acceptsEvent('selection'), true);
  assert.equal(lastSocket().url, 'ws://127.0.0.1:8765/_cellucid/ws');
  source.disconnect();
  assert.equal(source.getAnnDataSource(), null);
});

test('a served store is declared exactly', () => {
  const file = { url: '_cellucid/anndata/a%20b.h5ad', kind: 'h5ad', layout: 'file', size: 9, etag: '"9-1-2-3"' };
  const declared = requireServedAnnData({ file, defaults: {} }, 'anndata');
  assert.equal(declared.file.name, 'a b.h5ad');
  assert.equal(declared.file.route, file.url);
  assert.deepEqual(declared.defaults, {});
  for (const [label, value, refusal] of [
    ['an absolute URL', { ...file, url: 'http://elsewhere/a.h5ad' }, { code: 'served-file-route' }],
    ['a nested path', { ...file, url: '_cellucid/anndata/x/a.h5ad' }, { code: 'served-file-name' }],
    ['a parent segment', { ...file, url: '_cellucid/anndata/..' }, { code: 'served-file-name-canonical' }],
    ['a missing size', { url: file.url, kind: 'h5ad', layout: 'file', etag: file.etag }, { code: 'record-keys', missingKeys: ['size'] }],
    ['an empty file', { ...file, size: 0 }, { code: 'served-file-size' }],
    // The file's version: what is kept of it is filed under it.
    ['a missing ETag', { url: file.url, kind: 'h5ad', layout: 'file', size: 9 }, { code: 'record-keys', missingKeys: ['etag'] }],
    ['a weak ETag', { ...file, etag: 'W/"9-1"' }, { code: 'served-file-etag' }],
    ['an unquoted ETag', { ...file, etag: '9-1' }, { code: 'served-file-etag' }],
    ['an ETag that is not text', { ...file, etag: 9 }, { code: 'served-file-etag' }],
    // A Zarr store folder is listed by its metadata, a folder of files by the server.
    ['a listed Zarr folder', { url: '_cellucid/anndata/a.zarr/', kind: 'zarr', layout: 'folder', files: [] }, { code: 'record-keys', unexpectedKeys: ['files'] }],
    ['an unlisted MatrixMarket folder', { url: '_cellucid/anndata/a/', kind: 'mtx', layout: 'folder' }, { code: 'record-keys', missingKeys: ['files'] }],
    ['a Zarr folder whose version is not text', { url: '_cellucid/anndata/a.zarr/', kind: 'zarr', layout: 'folder', version: 7 }, { code: 'served-folder-version' }],
    ['a Zarr folder of an empty version', { url: '_cellucid/anndata/a.zarr/', kind: 'zarr', layout: 'folder', version: '' }, { code: 'served-folder-version' }],
    ['an empty listing', { url: '_cellucid/anndata/a/', kind: 'mtx', layout: 'folder', files: [] }, { code: 'served-folder-files' }],
    ['a path leaving the folder', { url: '_cellucid/anndata/a/', kind: 'mtx', layout: 'folder', files: [{ path: '../x', size: 1, etag: '"1"' }] }, { code: 'served-folder-file-path' }],
    ['an absolute path', { url: '_cellucid/anndata/a/', kind: 'mtx', layout: 'folder', files: [{ path: '/x', size: 1, etag: '"1"' }] }, { code: 'served-folder-file-path' }],
    ['a file listed twice', { url: '_cellucid/anndata/a/', kind: 'mtx', layout: 'folder', files: [{ path: 'x', size: 1, etag: '"1"' }, { path: 'x', size: 1, etag: '"1"' }] }, { code: 'served-folder-file-twice' }],
    ['a size that is not exact', { url: '_cellucid/anndata/a/', kind: 'mtx', layout: 'folder', files: [{ path: 'x', size: 1.5, etag: '"1"' }] }, { code: 'served-folder-file-size' }],
    ['a listed file without its ETag', { url: '_cellucid/anndata/a/', kind: 'mtx', layout: 'folder', files: [{ path: 'x', size: 1 }] }, { code: 'record-keys', missingKeys: ['etag'] }],
    ['a listed file with a weak ETag', { url: '_cellucid/anndata/a/', kind: 'mtx', layout: 'folder', files: [{ path: 'x', size: 1, etag: 'W/"1"' }] }, { code: 'served-file-etag' }],
  ]) {
    assert.throws(() => requireServedAnnData({ file: value, defaults: {} }, 'anndata'), refusal, label);
  }
  assert.throws(() => requireServedAnnData({ file }, 'anndata'), { code: 'record-keys', missingKeys: ['defaults'] });
  assert.equal(declared.file.etag, file.etag);
  const listed = requireServedAnnData({
    file: { url: '_cellucid/anndata/GSM7/', kind: 'mtx', layout: 'folder', files: [{ path: 'sub/m.mtx.gz', size: 3, etag: '"3-1"' }] },
    defaults: {},
  }, 'anndata');
  assert.deepEqual(listed.file.files, [{ path: 'sub/m.mtx.gz', size: 3, etag: '"3-1"' }]);
  assert.equal(listed.file.etag, null);
  const rds = requireServedAnnData({ file: { url: '_cellucid/anndata/x.rds.gz', kind: 'rds', layout: 'file', size: 5, etag: '"5-1"' }, defaults: {} }, 'anndata');
  assert.equal(rds.file.name, 'x.rds.gz');
});

test('a served file is known by the version its server states, so what is kept of it lasts and a rewrite is new', () => {
  const declare = etag => ({
    id: 'cells',
    anndata: requireServedAnnData({ file: { url: '_cellucid/anndata/cells.h5ad', kind: 'h5ad', layout: 'file', size: 9, etag }, defaults: {} }, 'anndata'),
  });
  const before = declare('"9-1-1-7"');
  const rewritten = declare('"9-2-2-7"');
  // The same size, another version: another store to open, never the one opened.
  assert.notEqual(servedStoreKey(SERVER, rewritten), servedStoreKey(SERVER, before));
  assert.equal(servedStoreKey(SERVER, declare('"9-1-1-7"')), servedStoreKey(SERVER, before));
  // Its identity names the version: kept for later visits (kept stores, gene
  // indexes), its byte cache filed under it, a rewrite filed apart.
  const identity = version => ({ kind: 'remote', key: 'remote:cells', version });
  assert.equal(persistsAcrossVisits(identity(before.anndata.file.etag)), true);
  const cached = version => rangeCacheKey({ url: `${SERVER}/_cellucid/anndata/cells.h5ad`, size: 9, identity: identity(version) });
  assert.notEqual(cached(before.anndata.file.etag), null);
  assert.notEqual(cached(rewritten.anndata.file.etag), cached(before.anndata.file.etag));
  // Each file of a listed folder alike.
  const folder = etag => servedStoreKey(SERVER, {
    id: 'cells',
    anndata: requireServedAnnData({ file: { url: '_cellucid/anndata/GSM7/', kind: 'mtx', layout: 'folder', files: [{ path: 'm.mtx.gz', size: 3, etag }] }, defaults: {} }, 'anndata'),
  });
  assert.notEqual(folder('"3-1"'), folder('"3-2"'));
});

test('a store its server makes of a file is known by the version it states, so what is computed on it is found again', () => {
  const declare = version => ({
    id: 'cells', name: 'Cells',
    anndata: requireServedAnnData({ file: { url: '_cellucid/anndata/cells.zarr/', kind: 'zarr', layout: 'folder', ...(version === null ? {} : { version }) }, defaults: {} }, 'anndata'),
  });
  const identity = version => {
    const { source } = servedReaderSource({ serverUrl: SERVER, dataset: declare(version), sourceType: 'remote' });
    return storeIdentityOf(source);
  };
  assert.equal(persistsAcrossVisits(identity('a1')), true);
  assert.deepEqual(identity('a1'), identity('a1'));
  assert.notDeepEqual(identity('a1'), identity('b2'), 'a file written again is another version');
  assert.notEqual(servedStoreKey(SERVER, declare('a1')), servedStoreKey(SERVER, declare('b2')));
  assert.equal(identity(null), null, 'a store of an object in memory lasts as long as it is open');
});

test('a file rewritten after the list was read is refused, never mixed into the version listed', async t => {
  silenceNotifications(t);
  const store = await servedStore('file');
  // The list states one version; the bytes now come with another.
  installServer(t, { ...store, answeredEtag: '"rewritten"' });
  const source = new RemoteDataSource();
  await source.connect({ url: SERVER });
  await assert.rejects(source.getMetadata('cells'), { name: 'ByteSourceError', code: 'changed' });
  assert.equal(source.getAnnDataSource(), null);
  source.disconnect();
});

test('concurrent metadata reads open the store once', async t => {
  silenceNotifications(t);
  const store = await servedStore('file');
  const requests = installServer(t, store);
  const once = new RemoteDataSource();
  await once.connect({ url: SERVER });
  await once.getMetadata('cells');
  const singleOpen = requests.length;
  once.disconnect();
  // The page keeps what the closed reader fetched; the second opening is
  // counted from a cold page as the first was.
  await coldPageCache();

  requests.length = 0;
  const source = new RemoteDataSource();
  await source.connect({ url: SERVER });
  const [first, second] = await Promise.all([
    source.getMetadata('cells'),
    source.getMetadata('cells'),
  ]);
  assert.equal(first, second);
  assert.equal(requests.length, singleOpen);
  assert.equal(await source.getMetadata('cells'), first);
  assert.equal(requests.length, singleOpen);
  source.disconnect();
});

for (const [label, connect] of [
  ['the remote source', async () => {
    const source = new RemoteDataSource();
    await source.connect({ url: SERVER });
    return source;
  }],
  ['the notebook bridge', async t => {
    const previousWindow = globalThis.window;
    globalThis.window = { location: new URL(`${SERVER}/?viewer=true&viewerId=viewer-1&viewerToken=secret-1&anndata=true`) };
    t.after(() => {
      globalThis.window = previousWindow;
    });
    const source = new ViewerHostDataSource({ serverUrl: SERVER, viewerId: 'viewer-1', viewerToken: 'secret-1' });
    assert.equal(await source.initialize(), true);
    await source.listDatasets();
    return source;
  }],
]) {
  test(`${label} asks the server which version it serves at every opening: a rewritten file opens as its new version`, async t => {
    silenceNotifications(t);
    const store = await servedStore('file');
    const requests = installServer(t, store);
    const served = globalThis.fetch;
    const listings = [];
    globalThis.fetch = async (input, init = {}) => {
      if (String(input).endsWith('/_cellucid/datasets')) listings.push(init.cache ?? 'default');
      return served(input, init);
    };
    const source = await connect(t);
    const first = await source.getMetadata('cells');
    const opened = source.getAnnDataSource();
    const listed = listings.length;
    // Unchanged: the listing is asked again, names the same store, and the
    // open one stands.
    const reads = requests.length;
    assert.equal(await source.getMetadata('cells'), first);
    assert.equal(listings.length, listed + 1, 'the listing is asked at every opening');
    assert.equal(requests.length, reads, 'the open store stands');
    assert.equal(source.getAnnDataSource(), opened);
    // Rewritten in place: the server lists another ETag and answers with it.
    // The open of the old version is not reused; the file opens anew, as the
    // version the server names now.
    store.file = { ...store.file, etag: '"rewritten"' };
    store.answeredEtag = '"rewritten"';
    const second = await source.getMetadata('cells');
    assert.notEqual(second, first);
    assert.notEqual(source.getAnnDataSource(), opened);
    assert.ok(requests.length > reads, 'the new version is read');
    assert.ok(listings.every(cache => cache === 'no-store'), `listing cache modes: ${listings.join(', ')}`);
    source.disconnect();
  });
}

test('a store that cannot be opened adopts nothing', async t => {
  silenceNotifications(t);
  const store = await servedStore('file');
  // Other bytes are another version, as a real server says: nothing the page
  // keeps of them can be taken for the real file's bytes.
  installServer(t, {
    ...store,
    bytes: new Uint8Array(store.bytes.length),
    file: { ...store.file, etag: '"zeroed"' },
    answeredEtag: '"zeroed"'
  });
  const source = new RemoteDataSource();
  await source.connect({ url: SERVER });
  await assert.rejects(source.listDatasets(), { code: 'file-not-hdf5' });
  await assert.rejects(source.getMetadata('cells'), { code: 'file-not-hdf5' });
  assert.equal(source.getAnnDataSource(), null);
  assert.throws(() => source.getBaseUrl('cells'), { code: 'server-dataset-not-open' });
  assert.equal(source.isConnected(), true);
});

test('a store still opening when the connection closes is released, not adopted', async t => {
  silenceNotifications(t);
  const store = await servedStore('file');
  installServer(t, store);
  const served = globalThis.fetch;
  let release;
  const held = new Promise(resolve => {
    release = resolve;
  });
  let holding = true;
  globalThis.fetch = async (input, init) => {
    if (holding && String(input).includes('/_cellucid/anndata/')) await held;
    return served(input, init);
  };
  const source = new RemoteDataSource();
  await source.connect({ url: SERVER });
  const opening = source.getMetadata('cells');
  const rejection = assert.rejects(opening, { name: 'AbortError', kind: 'superseded' });
  await new Promise(resolve => setImmediate(resolve));
  source.disconnect();
  holding = false;
  release();
  await rejection;
  assert.equal(source.getAnnDataSource(), null);
});

test('reading the dataset list again while a dataset opens does not cancel the open', async t => {
  silenceNotifications(t);
  const store = await servedStore('file');
  installServer(t, store);
  const served = globalThis.fetch;
  let release;
  const held = new Promise(resolve => {
    release = resolve;
  });
  let holding = false;
  globalThis.fetch = async (input, init) => {
    if (holding && String(input).includes('/_cellucid/anndata/')) await held;
    return served(input, init);
  };
  const source = new RemoteDataSource();
  await source.connect({ url: SERVER });
  await source.listDatasets();
  holding = true;
  const opening = source.getMetadata('cells');
  await new Promise(resolve => setImmediate(resolve));
  // The controls list every source while the startup dataset opens.
  holding = false;
  const relisted = source.listDatasets();
  release();
  const [metadata, [summary]] = await Promise.all([opening, relisted]);
  assert.equal(metadata.id, 'cells');
  assert.equal(summary.id, 'cells');
  assert.equal(source.getAnnDataSource()?.getType(), 'anndata');
  assert.equal(source.getAnnDataSource()?.format, 'h5ad');
  assert.equal(await source.getMetadata('cells'), metadata, 'the open stands');
  source.disconnect();
});

test('a store the server declares unchanged is described once, however often the list is read', async t => {
  silenceNotifications(t);
  const store = await servedStore('file');
  const requests = installServer(t, store);
  const source = new RemoteDataSource();
  await source.connect({ url: SERVER });
  const [first] = await source.listDatasets();
  const described = requests.length;
  assert.ok(described > 0);
  const [again] = await source.listDatasets();
  assert.deepEqual(again, first);
  assert.equal(requests.length, described, 'the second listing reads nothing from the store');
  source.refresh();
  // The page keeps what the describing reader fetched; the description
  // after the refresh is counted from a cold page.
  await coldPageCache();
  await source.listDatasets();
  assert.ok(requests.length > described, 'a refresh describes it again');
  source.disconnect();
});

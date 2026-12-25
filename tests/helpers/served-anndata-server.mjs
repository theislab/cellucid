/**
 * A Cellucid server for Node contract tests, answering exactly as the
 * Python server does (`cellucid.anndata_server`): its health, its info and
 * protocol, the one dataset it declares in `_cellucid/datasets`, and the
 * store's bytes: `206` with `Content-Range` for a range, `HEAD` with the
 * length, 404 for an absent Zarr key, every file's bytes with the `ETag` the
 * dataset list states for it (its version). It answers `globalThis.fetch`
 * for the test that installs it, at {@link SERVER} unless it names another
 * address.
 */
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

import { inProcessByteRangeCache } from './byte-range-cache-in-process.mjs';
import { viewerProtocolDocument } from '../../assets/js/data/viewer-protocol.js';
import { bytesByteSource } from '../../assets/js/formats/io/byte-source.js';
import { createByteReader } from '../../assets/js/formats/io/byte-reader.js';
import { entryMap } from '../../assets/js/formats/zip/archive.js';
import { openZipArchive } from '../../assets/js/formats/zip/index.js';
import { until } from './until.mjs';

/** Where the server answers. */
export const SERVER = 'http://127.0.0.1:8765';
const FIXTURES = new URL('../browser/fixtures/', import.meta.url);
/** The launch defaults the server states unless a store names its own. */
export const DEFAULTS = Object.freeze({
  embedding2d: { key: 'X_pca', columns: [3, 1] },
  knn: 'scvi_connectivities',
  normalizeEmbeddings: true,
  centroidMinPoints: 10,
});
/** The dataset the server declares unless a store names its own. */
export const DATASET = Object.freeze({ id: 'cells', name: 'Served cells' });
const PROTOCOL = Object.freeze(viewerProtocolDocument());
/** The version every fixture file is served as, as the dataset list states it. */
export const ETAG = '"fixture"';

function json(value) {
  return new Response(JSON.stringify(value), {
    status: 200,
    headers: { 'Content-Type': 'application/json' },
  });
}

/**
 * Start the next opening from a cold page: every closed reader has left (its
 * channel to the page's byte range cache ended, after the last ranges it
 * told the page to keep), and what the page kept is let go, so the requests
 * a store opening makes are counted, not answered from the page.
 */
export async function coldPageCache() {
  const cache = inProcessByteRangeCache();
  if (cache === null) return;
  // (A reader's `{end: true}` crosses its port as messages do, after no fixed time.)
  await until(() => cache.stats().channels === 0, 'every closed reader has left');
  cache.clear();
}

/** One resource as the Python server answers it: HEAD, a whole GET, or one range. */
function bytesResponse(bytes, method, range, etag = ETAG) {
  const headers = { 'Accept-Ranges': 'bytes', ETag: etag, 'Content-Type': 'application/octet-stream' };
  if (range === undefined) {
    return new Response(method === 'HEAD' ? null : bytes, {
      status: 200,
      headers: { ...headers, 'Content-Length': String(bytes.length) },
    });
  }
  const match = /^bytes=(\d*)-(\d*)$/.exec(range);
  assert.ok(match, `one exact byte range, got ${range}`);
  const start = match[1] === '' ? Math.max(0, bytes.length - Number(match[2])) : Number(match[1]);
  const end = match[1] === '' || match[2] === '' ? bytes.length - 1 : Math.min(Number(match[2]), bytes.length - 1);
  const part = bytes.subarray(start, end + 1);
  return new Response(method === 'HEAD' ? null : part, {
    status: 206,
    headers: { ...headers, 'Content-Length': String(part.length), 'Content-Range': `bytes ${start}-${end}/${bytes.length}` },
  });
}

async function zarrFolderKeys() {
  const bytes = new Uint8Array(await readFile(new URL('data-mapping-full.zarr.zip', FIXTURES)));
  const archive = await openZipArchive(createByteReader(bytesByteSource(bytes)), { name: 'data-mapping-full.zarr.zip' });
  const keys = new Map();
  for (const [key, entry] of entryMap(archive, 'data-mapping-full.zarr/')) {
    if (key !== '' && !key.endsWith('/')) keys.set(key, await entry.read());
  }
  return keys;
}

/**
 * One store as the server serves it, in a layout: `file` (an `.h5ad`),
 * `zip` (a zipped Zarr store), `folder` (a Zarr store folder) or `listed
 * folder` (a MatrixMarket folder the server lists). Its fields may be set
 * by the test: `dataset` (`{id, name}` it is declared as), `defaults`,
 * `answeredEtag` (the version its bytes come with), `counts` (null: the
 * server cannot read the data).
 */
export async function servedStore(layout) {
  if (layout === 'file') {
    const bytes = new Uint8Array(await readFile(new URL('data-mapping-full.h5ad', FIXTURES)));
    return { file: { url: '_cellucid/anndata/data-mapping-full.h5ad', kind: 'h5ad', layout, size: bytes.length, etag: ETAG }, bytes, type: 'h5ad' };
  }
  if (layout === 'zip') {
    const bytes = new Uint8Array(await readFile(new URL('data-mapping-full.zarr.zip', FIXTURES)));
    return { file: { url: '_cellucid/anndata/data-mapping-full.zarr.zip', kind: 'zarr', layout, size: bytes.length, etag: ETAG }, bytes, type: 'zarr' };
  }
  if (layout === 'listed folder') {
    // A MatrixMarket folder, GEO-named: a folder of files, listed by the server.
    const corpus = await openZipArchive(createByteReader(bytesByteSource(
      new Uint8Array(await readFile(new URL('../fixtures/rds/corpus.zip', import.meta.url))),
      { name: 'corpus.zip' }
    )), { name: 'corpus.zip' });
    const keys = new Map();
    for (const [inside, name] of [
      ['filtered_feature_bc_matrix/matrix.mtx.gz', 'GSM7_PBMC-matrix.mtx.gz'],
      ['filtered_feature_bc_matrix/features.tsv.gz', 'GSM7_PBMC-features.tsv.gz'],
      ['filtered_feature_bc_matrix/barcodes.tsv.gz', 'GSM7_PBMC-barcodes.tsv.gz'],
      // The cell table carries the embedding the matrix itself has none of.
      ['cell_metadata.csv', 'GSM7_PBMC-cell_metadata.csv'],
    ]) {
      keys.set(name, (await corpus.entry(`mtx/cellranger3/${inside}`).read()).slice());
    }
    const files = [...keys].map(([path, bytes]) => ({ path, size: bytes.length, etag: ETAG })).sort((a, b) => a.path.localeCompare(b.path, 'en'));
    return { file: { url: '_cellucid/anndata/GSM7/', kind: 'mtx', layout: 'folder', files }, keys, type: 'mtx', counts: null, defaults: { embedding2d: { key: 'X_umap', columns: [0, 1] } } };
  }
  return { file: { url: '_cellucid/anndata/data-mapping-full.zarr/', kind: 'zarr', layout }, keys: await zarrFolderKeys(), type: 'zarr' };
}

/**
 * The Python AnnData server, for one store, until the test ends. Returns
 * the store requests seen.
 *
 * @param {import('node:test').TestContext} t
 * @param {Object} store - {@link servedStore}'s, read at every request
 * @param {{server?: string}} [options] - `server`: the address it answers at
 * @returns {Array<{method: string, range: string|undefined}>}
 */
export function installServer(t, store, { server = SERVER } = {}) {
  // Every test's server states the one fixture version ("fixture") for
  // whatever it serves, which a real server never does for other bytes:
  // what the page kept of one test's server is let go before the next
  // test's (its readers left first).
  t.after(() => coldPageCache());
  const original = globalThis.fetch;
  const storeRequests = [];
  globalThis.fetch = async (input, init = {}) => {
    const url = new URL(String(input));
    assert.equal(url.origin, new URL(server).origin);
    const path = decodeURIComponent(url.pathname.slice(1));
    const method = init.method ?? 'GET';
    const range = init.headers?.Range;
    // A server that cannot read the data (an R object, a MatrixMarket
    // folder) reports no counts.
    const counts = store.counts === null ? { n_cells: null, n_genes: null } : { n_cells: 300, n_genes: 40 };
    if (path === '_cellucid/health') {
      return json({ status: 'ok', type: 'anndata', version: '1.2.3', format: store.file.kind, ...counts });
    }
    if (path === '_cellucid/info') {
      const { hostname, port } = new URL(server);
      return json({ version: '1.2.3', type: 'anndata', format: store.file.kind, host: hostname, port: Number(port || 80), ...counts, runtime: 'python' });
    }
    if (path === '_cellucid/protocol') return json(PROTOCOL);
    if (path === '_cellucid/datasets') {
      return json({ datasets: [{ ...(store.dataset ?? DATASET), anndata: { file: store.file, defaults: store.defaults ?? DEFAULTS } }] });
    }
    const route = decodeURIComponent(store.file.url);
    if (store.bytes !== undefined && path === route) {
      storeRequests.push({ method, range });
      return bytesResponse(store.bytes, method, range, store.answeredEtag ?? ETAG);
    }
    if (store.keys !== undefined && path.startsWith(route)) {
      storeRequests.push({ method, range });
      const bytes = store.keys.get(path.slice(route.length));
      if (bytes === undefined) return new Response('absent', { status: 404 });
      return bytesResponse(bytes, method, range);
    }
    return new Response('not found', { status: 404 });
  };
  t.after(() => {
    globalThis.fetch = original;
  });
  return storeRequests;
}

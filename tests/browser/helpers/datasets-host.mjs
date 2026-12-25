/**
 * The demo datasets (the datasets repository beside the checkout, or at
 * `CELLUCID_DATASETS_ROOT`) served from this machine as a host serves them:
 * byte ranges, and readable from any page, isolated or not. For the specs
 * that open a real dataset at its real size (Suo, 560,646 cells).
 *
 * A spec that opens one says so through `skipWithoutSample`, the one way
 * such a spec skips: where the sample is not checked out it is a skip, and
 * where siblings are required (`CELLUCID_REQUIRE_SIBLINGS=1`, CI's viewers
 * job) a failure. Every spec that calls it runs in that job, whose checkout
 * holds every sample of `SAMPLES` (`tests/browser-workflow-sharding-contract.test.mjs`,
 * `tests/ci-sibling-checkouts-contract.test.mjs`).
 */
import { createReadStream, existsSync, statSync } from 'node:fs';
import { readFile, readdir } from 'node:fs/promises';
import http from 'node:http';
import path from 'node:path';
import { pipeline } from 'node:stream';
import { fileURLToPath } from 'node:url';

import { absentSibling, siblingsRequired } from '../../../scripts/shared-files.mjs';
import { listenForBrowsers } from './free-port.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
export const DATASETS = path.join(process.env.CELLUCID_DATASETS_ROOT ?? path.resolve(HERE, '../../../../cellucid-datasets'), 'anndata');

/**
 * The samples of the datasets' catalog a spec opens, by catalog id: the
 * folder or file of `anndata/` it reads. Its preset (`<id>.cellucid-session`),
 * where it has one, is checked out beside it, as the catalog serves both.
 */
export const SAMPLES = Object.freeze({
  pancreas: 'pancreas.zarr',
  suo: 'suo.zarr',
  he: 'he.zarr',
  garcia: 'garcia.zarr',
  kanemaru: 'kanemaru.zarr',
  pbmc10k: 'pbmc10k_v3_filtered_feature_bc_matrix.h5',
  'pbmc10k-umap': 'pbmc10k-umap.zarr',
  'pbmc5k-protein': 'pbmc5k_protein_v3_filtered_feature_bc_matrix.h5',
});

/**
 * Skip the file, group or test it is called in where the datasets checkout
 * has no sample `id` (one of `SAMPLES`); a failure where siblings are
 * required. The browser twin of the Node tests' `skipAbsentDataset`.
 *
 * Called for a file or a group, a sample that is absent where siblings are
 * required fails each of its tests as it starts (Playwright's `test.skip`
 * with a function), never as the file is loaded: listing the tests
 * (`playwright --list`, the contracts that read the suites) loads every spec
 * file and runs none of them, and needs no sample checked out. Otherwise the
 * skip is decided as the file loads, so a test skipped for an absent sample
 * weighs nothing where Playwright shares the tests out (`--shard`).
 *
 * @param {{skip: (condition: boolean | (() => boolean), reason: string) => void, info: () => unknown}} test - Playwright's `test`
 * @param {keyof typeof SAMPLES} id
 */
export function skipWithoutSample(test, id) {
  const sample = SAMPLES[id];
  if (sample === undefined) throw new RangeError(`${id} is not a sample the specs open (SAMPLES), which CI checks out`);
  const at = path.join(DATASETS, sample);
  const reason = `the datasets checkout has no ${id} at ${at}`;
  const present = existsSync(at);
  if (present || !siblingsRequired() || runningTest(test)) {
    absentSibling(present, reason);
    test.skip(!present, reason);
    return;
  }
  test.skip(() => !absentSibling(existsSync(at), reason), reason);
}

/** Whether a test of `test` is running: `test.info()` answers only inside one. */
function runningTest(test) {
  try {
    test.info();
    return true;
  } catch {
    return false;
  }
}

/** Files read into memory at once, a host's way (a measured choice of the test: dozens at a time keep the disk busy). */
const HELD_AT_ONCE = 64;

/** A dataset read into `memory` by its path: a file (an `.h5`), or every file under a folder (a `.zarr`). */
async function hold(dataset, memory) {
  const files = statSync(dataset).isFile()
    ? [dataset]
    : (await readdir(dataset, { recursive: true, withFileTypes: true })).filter(entry => entry.isFile()).map(entry => path.join(entry.parentPath, entry.name));
  for (let at = 0; at < files.length; at += HELD_AT_ONCE) {
    await Promise.all(files.slice(at, at + HELD_AT_ONCE).map(async file => memory.set(file, await readFile(file))));
  }
}

/**
 * Serve the folder on a free port of this machine; the caller stops the
 * server (`stopServing`). The datasets named in `held` (a folder,
 * `suo.zarr`, or a file, the PBMC's `.h5`) are read into memory before it
 * answers, as a host answers
 * what it serves often from its cache:
 * a measured run then waits on the product and not on this machine's disk,
 * whose cache another run's memory may have emptied (the first byte of a
 * chunk then takes three to four times as long). The server keeps, for each
 * request it answered, when it came, when its first and its last byte left,
 * and its connection: `servedBetween` says what a stretch of time asked of
 * the host.
 *
 * @param {{held?: string[]}} [options]
 */
export async function serveDatasets({ held = [] } = {}) {
  /** @type {Map<string, Buffer>} */
  const memory = new Map();
  for (const name of held) await hold(path.join(DATASETS, name), memory);
  /** @type {Array<{at: number, first: number|null, end: number|null, socket: number}>} */
  const served = [];
  let sockets = 0;
  const server = http.createServer((request, response) => {
    if (request.method === 'GET') {
      const row = { at: performance.now(), first: null, end: null, socket: /** @type {any} */ (request.socket).servedId };
      served.push(row);
      const write = response.write.bind(response);
      response.write = (...args) => {
        row.first ??= performance.now();
        return write(...args);
      };
      const end = response.end.bind(response);
      response.end = (...args) => {
        row.first ??= performance.now();
        return end(...args);
      };
      response.on('close', () => { row.end = performance.now(); });
    }
    const headers = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'Range', 'Access-Control-Expose-Headers': 'Content-Range, Content-Length, Accept-Ranges', 'Cross-Origin-Resource-Policy': 'cross-origin', 'Accept-Ranges': 'bytes', 'Cache-Control': 'no-store' };
    if (request.method === 'OPTIONS') {
      response.writeHead(204, headers).end();
      return;
    }
    const file = path.join(DATASETS, decodeURIComponent(new URL(request.url, 'http://host').pathname));
    const kept = memory.get(file);
    if (kept === undefined && (!file.startsWith(DATASETS) || !existsSync(file) || !statSync(file).isFile())) {
      response.writeHead(404, headers).end();
      return;
    }
    const size = kept?.length ?? statSync(file).size;
    const range = /^bytes=(\d+)-(\d*)$/.exec(request.headers.range ?? '');
    const start = range === null ? 0 : Number(range[1]);
    const end = range === null || range[2] === '' ? size - 1 : Math.min(size - 1, Number(range[2]));
    response.writeHead(range === null ? 200 : 206, { ...headers, 'Content-Length': end - start + 1, ...(range === null ? {} : { 'Content-Range': `bytes ${start}-${end}/${size}` }) });
    if (request.method === 'HEAD') response.end();
    else if (kept !== undefined) response.end(kept.subarray(start, end + 1));
    // The read and the answer end together: a read that fails cuts the answer, as a host's does, and an answer cut
    // (the page gone, the host stopped) ends the read. `pipe` leaves the one open when the other ends.
    else pipeline(createReadStream(file, { start, end }), response, () => {});
  });
  server.on('connection', socket => { /** @type {any} */ (socket).servedId = ++sockets; });
  await listenForBrowsers(server);
  return Object.assign(server, { servedBetween: (from, to) => servedBetween(served, from, to) });
}

/**
 * Stop a host `serveDatasets` started: it takes no new connection and every
 * one it holds is ended, so what a page still asks of it is cut and the stop
 * ends at once. `server.close()` alone waits until each connection's request
 * and answer have ended, and once a server is closing Node no longer times out
 * a request: a request under way or an answer the page stopped reading would
 * hold the stop, and the test that awaits it, for good (the page is retired
 * only after the test's body).
 *
 * @param {import('node:http').Server} server
 */
export async function stopServing(server) {
  const closed = new Promise(resolve => server.close(resolve));
  server.closeAllConnections();
  await closed;
}

/** The middle of sorted `values`, and the value nine tenths of them do not pass; null for none. */
const quantiles = values => {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted.length === 0 ? { median: null, p90: null, most: null } : { median: sorted[sorted.length >> 1], p90: sorted[Math.floor(sorted.length * 0.9)], most: sorted[sorted.length - 1] };
};

/**
 * What the requests that came between `from` and `to` (`performance.now()`
 * of this thread) asked of the host: how many, how many it answered at once
 * on average and at most, over how many connections, its time to the first
 * byte and to the last, and the time a connection waited for its next
 * request once it had answered one (the browser's side of a round trip).
 */
function servedBetween(served, from, to) {
  const rows = served.filter(row => row.at >= from && row.at <= to);
  const edges = rows.flatMap(row => [[row.at, 1], [row.end ?? to, -1]]).sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  let open = 0;
  let weighted = 0;
  let most = 0;
  let last = from;
  for (const [at, change] of edges) {
    weighted += open * (at - last);
    last = at;
    open += change;
    most = Math.max(most, open);
  }
  const bySocket = new Map();
  for (const row of rows) bySocket.set(row.socket, [...(bySocket.get(row.socket) ?? []), row]);
  const gaps = [];
  for (const list of bySocket.values()) for (let i = 1; i < list.length; i++) if (list[i - 1].end !== null) gaps.push(list[i].at - list[i - 1].end);
  const round = ({ median, p90, most: highest }) => ({ median: median === null ? null : Number(median.toFixed(2)), p90: p90 === null ? null : Number(p90.toFixed(2)), most: highest === null ? null : Number(highest.toFixed(1)) });
  return {
    requests: rows.length,
    connections: bySocket.size,
    meanInFlight: Number((weighted / Math.max(1, to - from)).toFixed(2)),
    mostInFlight: most,
    firstByteMs: round(quantiles(rows.filter(row => row.first !== null).map(row => row.first - row.at))),
    answerMs: round(quantiles(rows.map(row => (row.end ?? to) - row.at))),
    nextRequestMs: round(quantiles(gaps)),
  };
}

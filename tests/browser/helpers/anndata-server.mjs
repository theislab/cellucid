/**
 * A Cellucid Python server (`cellucid serve`, `serve_anndata()`) or a host
 * viewer's server (`show_anndata()`, R's viewer), answered by request
 * interception: its health, server information and one dataset entry
 * (`_cellucid/datasets`), the dataset's file under `_cellucid/anndata/`,
 * served with `HEAD` and `Range` as the server serves it, and for a host its
 * protocol and viewer channel (a WebSocket at `_cellucid/ws`).
 */
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { VIEWER_PROTOCOL_SCHEMA } from '../../../assets/js/data/viewer-protocol.js';
import { fulfillFile } from './anndata-zarr-zip.mjs';

export function jsonResponse(route, payload) {
  return route.fulfill({
    status: 200,
    contentType: 'application/json',
    headers: { 'Access-Control-Allow-Origin': '*' },
    body: JSON.stringify(payload),
  });
}

/**
 * @param {Object} dataset
 * @param {string} dataset.id
 * @param {string} dataset.name
 * @param {string} dataset.file - The `.h5ad`, `.zarr.zip` or `.rds` on disk
 * @param {number|null} dataset.cells - Null for a file only the browser reads (an `.rds`), as the server says it
 * @param {number|null} dataset.genes
 * @param {Buffer} [dataset.bytes] - The file's bytes, when they are not on disk at `file`
 */
function servedDataset({ id, name, file, cells, genes, bytes = readFileSync(file) }) {
  const fileName = path.basename(file);
  const [kind, layout] = fileName.endsWith('.h5ad') ? ['h5ad', 'file'] : fileName.endsWith('.rds') ? ['rds', 'file'] : ['zarr', 'zip'];
  return {
    bytes,
    route: `_cellucid/anndata/${encodeURIComponent(fileName)}`,
    format: kind,
    summary: { n_cells: cells, n_genes: genes },
    entry: (route) => ({
      id,
      name,
      anndata: {
        // The file's version, as a server states the validator it answers with.
        file: { url: route, kind, layout, size: bytes.length, etag: `"${createHash('sha256').update(bytes).digest('hex').slice(0, 32)}"` },
        defaults: {},
      },
    }),
  };
}

/** A binary frame of the viewer's: a uint32 header length, the JSON header, the body. */
function binaryEvent(frame) {
  const start = 4 + frame.readUInt32LE(0);
  return { ...JSON.parse(frame.toString('utf8', 4, start)), body: frame.subarray(start) };
}

/**
 * A server at `origin` (no trailing slash) offering `dataset`.
 *
 * @param {import('@playwright/test').Page} page
 * @param {string} origin
 * @param {Object} dataset - See `servedDataset`
 * @param {{version?: string, info?: Object|null, viewerHost?: boolean, hostEvents?: string[], queued?: Object[], holdDatasets?: Promise|null}} [options]
 *   `info`: extra server information fields (`host`, `port`), or null for a
 *   host viewer's server, which has none. `viewerHost` also answers the host's
 *   `protocol` route and its viewer channel: the channel answers `hello`
 *   with `welcome` and records every event the viewer sends after it (a
 *   binary frame's as its header and its `body`);
 *   `hostEvents` are the events the host says it accepts (`ready` alone by
 *   default), `queued` the messages it sends the moment the viewer connects
 *   (what a script asked before the page was open), and `send` sends the
 *   viewer a message as the host.
 *   `holdDatasets` holds the dataset list until it settles.
 * @returns {Promise<{events: Object[], send: (message: Object) => void}>}
 */
export async function serveAnnDataServer(
  page,
  origin,
  dataset,
  { version = '0.9.6', info = null, viewerHost = false, hostEvents = ['ready'], queued = [], holdDatasets = null } = {},
) {
  const served = servedDataset(dataset);
  const summary = { format: served.format, ...served.summary };
  const events = [];
  let channel = null;
  await page.route(`${origin}/_cellucid/health`, route =>
    jsonResponse(route, { status: 'ok', type: 'anndata', version, ...summary }));
  if (info !== null || viewerHost) {
    // A viewer's host names the program serving it (`runtime`).
    await page.route(`${origin}/_cellucid/info`, route =>
      jsonResponse(route, {
        version, type: 'anndata', ...summary, host: '127.0.0.1', port: 8765, runtime: 'python', ...(info ?? {}),
      }));
  }
  await page.route(`${origin}/_cellucid/datasets`, async route => {
    if (holdDatasets !== null) await holdDatasets;
    await jsonResponse(route, { datasets: [served.entry(served.route)] }).catch(() => {});
  });
  await page.route(`${origin}/${served.route}`, route => fulfillFile(route, served.bytes));
  if (viewerHost) {
    // A current host publishes its channel and what it accepts on it.
    await page.route(`${origin}/_cellucid/protocol`, route =>
      jsonResponse(route, { schema: VIEWER_PROTOCOL_SCHEMA, channel: '_cellucid/ws', commands: [], events: hostEvents }));
    await page.routeWebSocket(`${origin.replace(/^http/, 'ws')}/_cellucid/ws`, socket => {
      channel = socket;
      let welcomed = false;
      socket.onMessage(message => {
        const value = typeof message === 'string' ? JSON.parse(message) : binaryEvent(message);
        if (!welcomed) {
          welcomed = value?.type === 'hello';
          if (welcomed) for (const said of [{ type: 'welcome' }, ...queued]) socket.send(JSON.stringify(said));
          else socket.close({ code: 4401, reason: 'expected hello' });
          return;
        }
        events.push(value);
      });
    });
  }
  const send = message => {
    if (channel === null) throw new Error('No viewer has opened the host\'s channel.');
    channel.send(JSON.stringify(message));
  };
  return { events, send };
}

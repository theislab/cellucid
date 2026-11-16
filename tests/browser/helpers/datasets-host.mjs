/**
 * The demo datasets (the datasets repository beside the checkout, or at
 * `CELLUCID_DATASETS_ROOT`) served from this machine as a host serves them:
 * byte ranges, and readable from any page, isolated or not. For the specs
 * that open a real dataset at its real size (Suo, 561,947 cells); each
 * skips where the folder is not there.
 */
import { createReadStream, existsSync, statSync } from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
export const DATASETS = path.join(process.env.CELLUCID_DATASETS_ROOT ?? path.resolve(HERE, '../../../../cellucid-datasets'), 'anndata');

/** Serve the folder on a free port of this machine; the caller closes the server. */
export function serveDatasets() {
  const server = http.createServer((request, response) => {
    const headers = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'Range', 'Access-Control-Expose-Headers': 'Content-Range, Content-Length, Accept-Ranges', 'Cross-Origin-Resource-Policy': 'cross-origin', 'Accept-Ranges': 'bytes', 'Cache-Control': 'no-store' };
    if (request.method === 'OPTIONS') {
      response.writeHead(204, headers).end();
      return;
    }
    const file = path.join(DATASETS, decodeURIComponent(new URL(request.url, 'http://host').pathname));
    if (!file.startsWith(DATASETS) || !existsSync(file) || !statSync(file).isFile()) {
      response.writeHead(404, headers).end();
      return;
    }
    const { size } = statSync(file);
    const range = /^bytes=(\d+)-(\d*)$/.exec(request.headers.range ?? '');
    if (range === null) {
      response.writeHead(200, { ...headers, 'Content-Length': size });
      if (request.method === 'HEAD') response.end();
      else createReadStream(file).pipe(response);
      return;
    }
    const start = Number(range[1]);
    const end = range[2] === '' ? size - 1 : Math.min(size - 1, Number(range[2]));
    response.writeHead(206, { ...headers, 'Content-Length': end - start + 1, 'Content-Range': `bytes ${start}-${end}/${size}` });
    createReadStream(file, { start, end }).pipe(response);
  });
  return new Promise(resolve => server.listen(0, '127.0.0.1', () => resolve(server)));
}

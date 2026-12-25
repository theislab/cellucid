/**
 * A web host a page reaches over the network: a server at this machine's own
 * address there, which is no loopback one. The app reads it as any remote
 * host (what it reads is kept, `data/kept/kept-parts.js`), and a browser
 * taken offline cannot reach it. A page under a service worker reaches it in
 * every engine; what such a page asks passes no route in WebKit, so a host
 * played with `route` answers nothing there. Its answers can be made to
 * break on the wire (`breakAnswers`), as those of a real one do: no request
 * is intercepted in the browser, so every thread meets the fault itself.
 */
import http from 'node:http';
import { networkInterfaces } from 'node:os';

import { listenForBrowsers } from './free-port.mjs';

/** This machine's addresses on its networks (IPv4), loopback left out. @returns {string[]} */
export function networkAddresses() {
  return Object.values(networkInterfaces()).flat().filter(each => !each.internal && each.family === 'IPv4').map(each => each.address);
}

/**
 * The ways an answer breaks (`breakAnswers`): the connection refused, a
 * status, another site's page in place of the data, the bytes cut in the
 * middle, no byte after the middle, none at all, one byte changed, the whole
 * file where a range was asked for.
 */
export const WIRE_FAULTS = Object.freeze([
  'refused', '403', '404', '429', '500', '503', 'web page', 'cut', 'stalled', 'silent', 'changed', 'whole',
]);

const PAGE = Buffer.from('<!doctype html><html><title>Sign in to the network</title><body>Accept the terms to go on.</body></html>');

/**
 * Serve files as a public host does: byte ranges, a version (`ETag`), readable by other websites. Stop it with `stop`.
 *
 * @returns {Promise<{host: string, origin: string, asked: number, broken: string[], sent: Array<[string, number, number]>, put: (path: string, bytes: Uint8Array, version?: string) => string,
 *   breakAnswers: (fault: {how: string, n?: number, times?: number, about?: string}|null) => void,
 *   fallSilent: () => void, answerAgain: () => void, stop: () => Promise<void>}>}
 *   `asked`: the requests that came; `broken`: the paths whose answer broke; `sent`: the ranges sent whole, as `[path, start, end)`
 *   (`versioned-host.mjs` `readsKept`); `put`: the address of the file from now
 *   on; `breakAnswers`: the `n`-th answer from now on, of the paths that hold `about`, breaks as `how` says, and
 *   `times - 1` after it; `fallSilent`: no request is answered from then on; `answerAgain`: as a host started again,
 *   which ends the connections left waiting
 */
export async function startNetworkHost() {
  const files = new Map();
  const served = { asked: 0, broken: [], /** @type {Array<[string, number, number]>} */ sent: [] };
  let fault = null;
  /** How the answer to a request for `path` breaks, or null. */
  const fateOf = path => {
    if (fault === null || !path.includes(fault.about)) return null;
    fault.seen++;
    if (fault.seen < fault.n || fault.seen >= fault.n + fault.times) return null;
    served.broken.push(path);
    return fault.how;
  };
  const server = http.createServer((request, response) => {
    served.asked++;
    const headers = {
      'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'Range', 'Access-Control-Expose-Headers': 'ETag, Last-Modified, Content-Range, Content-Length, Retry-After',
      'Cross-Origin-Resource-Policy': 'cross-origin', 'Accept-Ranges': 'bytes', 'Cache-Control': 'no-store',
    };
    const path = decodeURIComponent(new URL(request.url, 'http://host').pathname);
    const how = fateOf(path);
    if (how === 'silent') return;
    if (how === 'refused') {
      request.socket.destroy();
      return;
    }
    if (how === 'web page') {
      response.writeHead(200, { ...headers, 'Content-Type': 'text/html', 'Content-Length': PAGE.length }).end(request.method === 'HEAD' ? undefined : PAGE);
      return;
    }
    if (/^\d+$/.test(how ?? '')) {
      response.writeHead(Number(how), { ...headers, ...(how === '429' ? { 'Retry-After': '1' } : {}) }).end();
      return;
    }
    const file = files.get(path);
    if (request.method === 'OPTIONS' || file === undefined) {
      response.writeHead(file === undefined ? 404 : 204, headers).end();
      return;
    }
    const { bytes, version } = file;
    const range = how === 'whole' ? null : /^bytes=(\d*)-(\d*)$/.exec(request.headers.range ?? '');
    const last = range !== null && range[1] === '';
    const start = range === null ? 0 : last ? Math.max(0, bytes.length - Number(range[2])) : Number(range[1]);
    const end = range === null || last || range[2] === '' ? bytes.length - 1 : Math.min(bytes.length - 1, Number(range[2]));
    response.writeHead(range === null ? 200 : 206, {
      ...headers, ETag: `"${version}"`, 'Last-Modified': 'Tue, 27 Oct 2026 10:00:00 GMT', 'Content-Length': end - start + 1,
      ...(range === null ? {} : { 'Content-Range': `bytes ${start}-${end}/${bytes.length}` }),
    });
    const body = bytes.subarray(start, end + 1);
    if (request.method === 'HEAD') response.end();
    else if (how === 'cut') response.write(body.subarray(0, body.length >> 1), () => request.socket.destroy());
    else if (how === 'stalled') response.write(body.subarray(0, body.length >> 1));
    else if (how === 'changed') response.end(body.map((byte, at) => (at === body.length >> 1 ? byte ^ 0xff : byte)));
    else {
      served.sent.push([path, start, end + 1]);
      response.end(body);
    }
  });
  const [address] = networkAddresses();
  const host = `${address}:${await listenForBrowsers(server, address)}`;
  const breakAnswers = next => {
    if (next !== null && !WIRE_FAULTS.includes(next.how)) throw new TypeError(`An answer breaks as one of WIRE_FAULTS, not ${JSON.stringify(next.how)}.`);
    fault = next === null ? null : { n: 1, times: 1, about: '', ...next, seen: 0 };
  };
  return Object.assign(served, {
    host,
    origin: `http://${host}`,
    put(path, bytes, version = '1') {
      files.set(path, { bytes, version });
      return `http://${host}${path}`;
    },
    breakAnswers,
    fallSilent() {
      breakAnswers({ how: 'silent', times: Infinity });
    },
    answerAgain() {
      breakAnswers(null);
      server.closeAllConnections();
    },
    async stop() {
      const closed = new Promise(resolve => server.close(resolve));
      server.closeAllConnections();
      await closed;
    },
  });
}

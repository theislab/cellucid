import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { lstat, readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  BROWSER_TEST_PORT_VARIABLE,
  BROWSER_TEST_SAMPLE_PORT_VARIABLE,
  ISOLATION_HEADERS,
  answersIsolated,
  deployedBuild,
  describePortInUse,
  resolveBrowserTestPorts,
  servesSources,
} from './browser-test-ports.mjs';
import { relativePath } from './lib/relative-path.mjs';
import { workingTreePage } from './lib/working-tree-page.mjs';

const repositoryRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
// `npm run serve` (`--published-catalog`): the app as a developer runs it on
// this machine, the page naming the published sample catalog as deployed.
// Without it, the browser tests' page, naming the suite's own catalog. Either
// way the page asked for under this machine's own names runs its sources
// (`servedIndexPage`), and every answer is `Cache-Control: no-store`, so an
// edited module is the one the next reload runs (a server without cache
// headers, such as `python -m http.server`, lets the browser keep a module it
// guessed fresh; and the page it serves, unmarked, runs the page bundle).
//
// How the application port answers is the run's, or one browser's
// (`hostHeaders`): under the isolation headers a host may send, or without
// them (`CELLUCID_BROWSER_TEST_ISOLATED`, `scripts/browser-test-ports.mjs`).
const PUBLISHED_CATALOG_FLAG = '--published-catalog';
const unknownArguments = process.argv.slice(2).filter(argument => argument !== PUBLISHED_CATALOG_FLAG);
if (unknownArguments.length > 0) {
  throw new TypeError(`serve-browser-tests.mjs takes only ${PUBLISHED_CATALOG_FLAG}; received ${unknownArguments.join(' ')}.`);
}
const publishedCatalog = process.argv.includes(PUBLISHED_CATALOG_FLAG);
const { host, port, samplePort, isolated } = resolveBrowserTestPorts();
const inventory = JSON.parse(
  await readFile(
    path.join(repositoryRoot, 'cellucid-web-assets.json'),
    'utf8'
  )
);
if (
  inventory === null ||
  typeof inventory !== 'object' ||
  Array.isArray(inventory) ||
  inventory.version !== 1 ||
  !Array.isArray(inventory.assets) ||
  !Array.isArray(inventory.pages_without_isolation_headers) ||
  inventory.pages_without_isolation_headers.some(path => typeof path !== 'string')
) {
  throw new TypeError(
    'Browser-test server requires the exact web asset inventory v1.'
  );
}
const inventoryContentTypes = new Map();
for (const asset of inventory.assets) {
  if (
    asset === null ||
    typeof asset !== 'object' ||
    Array.isArray(asset) ||
    typeof asset.path !== 'string' ||
    typeof asset.content_type !== 'string' ||
    inventoryContentTypes.has(asset.path)
  ) {
    throw new TypeError(
      'Browser-test server requires unique inventory paths and content types.'
    );
  }
  inventoryContentTypes.set(asset.path, asset.content_type);
}
const contentTypes = new Map([
  ['.bin', 'application/octet-stream'],
  ['.css', 'text/css; charset=utf-8'],
  ['.glb', 'model/gltf-binary'],
  // A file of the library: compressed as published, never as a transfer's encoding.
  ['.gz', 'application/gzip'],
  ['.h5ad', 'application/x-hdf5'],
  ['.htm', 'text/html; charset=utf-8'],
  ['.html', 'text/html; charset=utf-8'],
  ['.ico', 'image/vnd.microsoft.icon'],
  ['.jpeg', 'image/jpeg'],
  ['.jpg', 'image/jpeg'],
  ['.js', 'text/javascript; charset=utf-8'],
  ['.json', 'application/json; charset=utf-8'],
  ['.jsonc', 'application/json; charset=utf-8'],
  ['.map', 'application/json; charset=utf-8'],
  ['.mjs', 'text/javascript; charset=utf-8'],
  ['.png', 'image/png'],
  ['.svg', 'image/svg+xml'],
  ['.txt', 'text/plain; charset=utf-8'],
  ['.wasm', 'application/wasm'],
  ['.webmanifest', 'application/manifest+json; charset=utf-8'],
  ['.webp', 'image/webp'],
  ['.woff', 'font/woff'],
  ['.ttf', 'font/ttf'],
  ['.woff2', 'font/woff2'],
  ['.xml', 'application/xml; charset=utf-8'],
  ['.zip', 'application/zip'],
]);

/**
 * The headers every answer to `request` carries, whatever it answers (a file,
 * a part of one, a `HEAD`, an error), as a host's rule adds them to every
 * response it sends:
 *
 * - the CORS sample port stands for a dataset host: it lets every site read
 *   it, and sends nothing else;
 * - the application port answers under the isolation headers when the run
 *   is served so, or the request's cookie says so, on every path the rule
 *   covers, which is every path but the pages the inventory names as served
 *   without them (`answersIsolated`, `scripts/browser-test-ports.mjs`). A worker
 *   started by a page under them must find the embedder policy on its own
 *   script, and a page asks for its policy with a `HEAD`
 *   (`assets/js/utils/embedder-policy.js`), so no kind of answer is left out.
 *
 * @param {import('node:http').IncomingMessage} request
 * @param {string} pathname the path asked for; empty when it could not be read
 * @returns {Record<string, string>}
 */
function hostHeaders(request, pathname) {
  if (request.socket.localPort === samplePort) return { 'Access-Control-Allow-Origin': '*' };
  return answersIsolated({
    pathname,
    cookie: request.headers.cookie,
    isolated,
    unisolatedPages: inventory.pages_without_isolation_headers,
  }) ? ISOLATION_HEADERS : {};
}

// A fixture service worker may take the application's whole scope, as the
// site's own does from the root: a worker's script may only control paths
// below its own folder unless its answer allows more.
const SERVICE_WORKER_FIXTURES = /^\/tests\/browser\/fixtures\/service-workers\/[^/]+\.js$/;

function send(response, statusCode, message, common) {
  const body = `${message}\n`;
  response.writeHead(statusCode, {
    ...common,
    'Cache-Control': 'no-store',
    'Content-Length': Buffer.byteLength(body),
    'Content-Type': 'text/plain; charset=utf-8',
  });
  response.end(body);
}

function sendBytes(request, response, bytes, contentType, common) {
  response.writeHead(200, {
    ...common,
    'Accept-Ranges': 'bytes',
    'Cache-Control': 'no-store',
    'Content-Length': bytes.length,
    'Content-Type': contentType,
  });
  response.end(request.method === 'HEAD' ? undefined : bytes);
}

// Under this machine's own names (`servesSources`) the page is the working
// tree's, marked to run its sources (`scripts/lib/working-tree-page.mjs`);
// under any other (`deployed.localhost`) it is the page as deployed, which
// runs the page bundle.
//
// The page as deployed names the published sample catalog and library, and so
// does `npm run serve`. For the browser tests it names the suite's own: a
// spec's page never depends on a published site by opening the app or a method
// (`tests/browser/helpers/outside-requests.mjs`), whatever its address, and a
// spec about another catalog still names it (`?sampleCatalog=`).
//
// A browser whose cookie deploys another build (`deployedBuild`) is served the
// page as that later deploy of the same files: it names that build id.
/** The sites the page names, each by its meta element, and the folder of the suite's own in its place. */
const SUITE_SITES = Object.freeze([
  ['cellucid-sample-catalog', 'tests/browser/fixtures/catalog/'],
  ['cellucid-library', 'tests/fixtures/library/'],
]);

/**
 * Modules that hold the page's one instance of something, by what holds it on the page itself. A page as deployed runs
 * them from its bundle, so one a test imports there by its path is a second instance, which knows nothing of the page:
 * a wait for its actions ends at once, whatever the page does. The server answers such an import with a script that
 * says so, and the test fails instead of waiting for nothing. Only modules that nothing a test runs by its path there
 * imports in its turn: the determinism specs run every kernel so.
 */
const HELD_BY_THE_PAGE = new Map([
  ['assets/js/app/actions/index.js', 'window._cellucidActions'],
  ['assets/js/app/notification-center.js', 'its cards, as a person sees them'],
]);

/** What a script of `request` gets in place of the module at `relative`, or null where it is the module. */
function secondInstance(request, relative) {
  const instead = HELD_BY_THE_PAGE.get(relative);
  if (instead === undefined || request.headers['sec-fetch-dest'] !== 'script' || servesSources(new URL(`http://${request.headers.host}`).hostname)) return null;
  return Buffer.from(`throw new Error(${JSON.stringify(`A page as deployed runs its bundle: ${relative} imported by its path is a second instance that knows nothing of the page. Ask the page: ${instead}.`)});\n`);
}

async function servedIndexPage(request) {
  const built = await readFile(path.join(repositoryRoot, 'index.html'), 'utf8');
  const build = deployedBuild(request.headers.cookie);
  const buildId = /(<meta name="cellucid-web-build-id" content=")[^"]*(")/;
  if (build !== null && !buildId.test(built)) throw new Error('index.html names no build id to deploy another in');
  const file = build === null ? built : built.replace(buildId, (_, before, after) => before + build + after);
  const origin = new URL(`http://${request.headers.host}`).origin;
  const html = servesSources(new URL(origin).hostname) ? workingTreePage(file, origin) : file;
  if (publishedCatalog) return Buffer.from(html);
  let page = html;
  for (const [name, folder] of SUITE_SITES) {
    const named = page.replace(new RegExp(`(<meta name="${name}" content=")[^"]*(")`), (_, before, after) => `${before}${origin}/${folder}${after}`);
    if (named === page) throw new Error(`index.html names no ${name} to serve the suite's own in`);
    page = named;
  }
  return Buffer.from(page);
}

// The web asset inventory this server publishes describes the bytes it serves.
// Its `index.html` is the rewritten page above, not the file on disk, so that
// entry's SHA-256 and size are the served page's: a client that verifies the
// site against its inventory (the Python and R packages' web cache, given
// `--web-source-url` this server, the documented way to run a local build)
// accepts the page it is actually given.
async function servedInventory(request) {
  const published = JSON.parse(
    await readFile(path.join(repositoryRoot, 'cellucid-web-assets.json'), 'utf8')
  );
  const page = await servedIndexPage(request);
  const entry = published.assets?.find(asset => asset?.path === 'index.html');
  if (entry === undefined) throw new Error('The web asset inventory declares no index.html');
  entry.sha256 = createHash('sha256').update(page).digest('hex');
  entry.bytes = page.length;
  return Buffer.from(`${JSON.stringify(published, null, 2)}\n`);
}

async function serve(request, response) {
  const allowCors = request.socket.localPort === samplePort;
  if (request.method !== 'GET' && request.method !== 'HEAD') {
    send(response, 405, 'Method Not Allowed', hostHeaders(request, ''));
    return;
  }

  let pathname;
  try {
    pathname = decodeURIComponent(new URL(request.url, `http://${host}:${port}`).pathname);
  } catch {
    send(response, 400, 'Invalid request URL', hostHeaders(request, ''));
    return;
  }
  const common = {
    ...hostHeaders(request, pathname),
    ...(SERVICE_WORKER_FIXTURES.test(pathname) ? { 'Service-Worker-Allowed': '/' } : {}),
  };
  if (pathname === '/') pathname = '/index.html';

  const candidate = path.resolve(repositoryRoot, `.${pathname}`);
  const relative = relativePath(repositoryRoot, candidate);
  if (relative.startsWith('..') || path.isAbsolute(relative)) {
    send(response, 403, 'Forbidden', common);
    return;
  }
  // Developer secrets (`.env`: API keys for the live agent tests) and the
  // repository's own metadata are never served, though they sit in the root.
  if (relative.split('/').some(segment => segment === '.git' || /^\.env(?:\.|$)/.test(segment))) {
    send(response, 403, 'Forbidden', common);
    return;
  }

  let metadata;
  try {
    metadata = await lstat(candidate);
  } catch {
    send(response, 404, 'Not Found', common);
    return;
  }
  if (!metadata.isFile() || metadata.isSymbolicLink()) {
    send(response, 404, 'Not Found', common);
    return;
  }

  const extension = path.extname(candidate).toLowerCase();
  // The keys of a Zarr store folder carry no extension (`.zgroup`, `X/0.0`,
  // `zarr.json`): every file below a `.zarr/` folder is served as bytes.
  // The CORS port serves datasets opened by link: every file the site does not
  // type (a .loom, an .rds, a MatrixMarket folder's matrix.mtx.gz, whatever the
  // app reads now or later) is its bytes. The application port stays exact:
  // an unknown type there is a site file the inventory has not typed.
  const contentType = pathname === '/_cellucid/health'
    ? 'text/plain; charset=utf-8'
    : inventoryContentTypes.get(relative) ??
      (/\.zarr\//.test(relative) ? 'application/octet-stream' : contentTypes.get(extension)) ??
      (allowCors ? 'application/octet-stream' : undefined);
  if (contentType === undefined) {
    send(
      response,
      415,
      `Unsupported file type: ${extension || '(none)'}`,
      common
    );
    return;
  }

  if (relative === 'index.html') {
    sendBytes(request, response, await servedIndexPage(request), contentType, common);
    return;
  }
  const second = secondInstance(request, relative);
  if (second !== null) {
    sendBytes(request, response, second, contentType, common);
    return;
  }
  if (relative === 'cellucid-web-assets.json') {
    sendBytes(request, response, await servedInventory(request), contentType, common);
    return;
  }

  // One `bytes=a-b` range, as the link source's in-place reads send, is
  // answered with 206 and that slice; anything else gets the whole file.
  const range = /^bytes=(\d+)-(\d+)$/.exec(request.headers.range ?? '');
  const start = range === null ? 0 : Number(range[1]);
  const end = range === null ? metadata.size - 1 : Math.min(Number(range[2]), metadata.size - 1);
  if (range !== null && start > end) {
    response.writeHead(416, {
      ...common,
      'Content-Range': `bytes */${metadata.size}`,
    });
    response.end();
    return;
  }
  response.writeHead(range === null ? 200 : 206, {
    ...common,
    'Accept-Ranges': 'bytes',
    'Cache-Control': 'no-store',
    'Content-Length': end - start + 1,
    'Content-Type': contentType,
    ...(range === null ? {} : { 'Content-Range': `bytes ${start}-${end}/${metadata.size}` }),
  });
  // An empty file has no byte to stream: a read
  // stream refuses `end: -1`, and the connection would drop unanswered.
  if (request.method === 'HEAD' || metadata.size === 0) {
    response.end();
    return;
  }

  const stream = createReadStream(candidate, { start, end });
  stream.on('error', () => {
    if (!response.headersSent) {
      send(response, 500, 'Read failure', common);
    } else {
      response.destroy();
    }
  });
  stream.pipe(response);
}

// A request that never reaches the client is one test's problem. A server that
// stops listening is every later test's problem, and it reports as
// `ERR_CONNECTION_REFUSED` in specs that have nothing to do with the cause.
// Nothing a client does may end this process.
//
// Two things could. `serve` is `async`, so anything it throws after the request
// is aborted -- writing a head to a socket the client has already reset, which
// is exactly what the publication-abort specs do on purpose -- would be an
// unhandled rejection, and an unhandled rejection ends a Node process. And a
// bind-failure handler registered permanently rather than for the bind would
// call `process.exit(1)` on any later server error.
function handle(request, response) {
  const abandon = () => {
    if (!response.destroyed) response.destroy();
  };
  request.on('error', abandon);
  response.on('error', abandon);
  Promise.resolve()
    .then(() => serve(request, response))
    .catch(error => {
      // A client that goes away mid-response is ordinary here and silent. Any
      // other failure is worth seeing, and neither ends the process.
      const code = error?.code;
      if (
        code !== 'ECONNRESET' &&
        code !== 'EPIPE' &&
        code !== 'ERR_STREAM_DESTROYED' &&
        code !== 'ERR_STREAM_WRITE_AFTER_END'
      ) {
        process.stderr.write(
          `Browser-test server request failed: ${error?.stack || error}\n`
        );
      }
      abandon();
    });
}

const server = createServer(handle);
const sampleServer = createServer(handle);

// Node closes an idle keep-alive connection after five seconds by default. A
// client that reuses that connection at the same moment gets `ECONNRESET`;
// browsers retry such a request transparently, but Playwright's `route.fetch`
// does not, so a spec proxying through it would fail at random. Idle connections
// are kept far longer than any spec waits between requests, and the header
// deadline must exceed the keep-alive one.
for (const activeServer of [server, sampleServer]) {
  activeServer.keepAliveTimeout = 120_000;
  activeServer.headersTimeout = 121_000;
}

let bindFailed = false;

function reportListenFailure(error, role, listenPort, variable) {
  if (error.code === 'EADDRINUSE') {
    process.stderr.write(`${describePortInUse(role, listenPort, variable)}\n`);
  } else {
    process.stderr.write(
      `Browser-test ${role} server cannot bind ${host}:${listenPort}: ` +
        `${error.stack || error}\n`
    );
  }
  // The peer server may already be listening, and a half-bound pair would
  // leave the run waiting for an address that will never answer: both are
  // closed (one still binding is closed when it binds, in listenOnce) and the
  // process ends with status 1 once nothing holds it. Not process.exit():
  // Node can deadlock there, joining a V8 background thread that waits for a
  // garbage collection only the exiting main thread could run (measured:
  // 38_decisions_testing_and_hosted_runners/01_contract_suite.md).
  bindFailed = true;
  process.exitCode = 1;
  for (const activeServer of [server, sampleServer]) {
    if (activeServer.listening) activeServer.close();
    activeServer.closeAllConnections();
  }
}

/**
 * Bind one server, exiting only if the address itself cannot be taken.
 *
 * The bind handler is `once` and is removed the moment the socket is listening,
 * so a runtime error afterwards is reported and survived rather than being
 * routed into the bind-failure exit by a handler that outlived its purpose.
 */
function listenOnce(activeServer, role, listenPort, variable, announce) {
  const onBindFailure = error => {
    reportListenFailure(error, role, listenPort, variable);
  };
  activeServer.once('error', onBindFailure);
  activeServer.on('clientError', (_error, socket) => {
    if (!socket.destroyed) socket.destroy();
  });
  activeServer.listen(listenPort, host, () => {
    activeServer.removeListener('error', onBindFailure);
    if (bindFailed) {
      activeServer.close();
      return;
    }
    activeServer.on('error', error => {
      process.stderr.write(
        `Browser-test ${role} server error: ${error.stack || error}\n`
      );
    });
    process.stdout.write(announce);
  });
}

listenOnce(
  server,
  'application',
  port,
  BROWSER_TEST_PORT_VARIABLE,
  `Browser-test server listening on http://${host}:${port}\n`
);
listenOnce(
  sampleServer,
  'CORS sample',
  samplePort,
  BROWSER_TEST_SAMPLE_PORT_VARIABLE,
  `CORS sample server listening on http://${host}:${samplePort}\n`
);

// Last line of defense. Every path above is handled, but a static server that
// dies takes an entire batch with it and reports the death nowhere near its
// cause, so an escape is logged and survived rather than fatal.
process.on('uncaughtException', error => {
  process.stderr.write(
    `Browser-test server uncaught: ${error?.stack || error}\n`
  );
});
process.on('unhandledRejection', reason => {
  process.stderr.write(
    `Browser-test server unhandled rejection: ${reason?.stack || reason}\n`
  );
});

function shutdown() {
  for (const activeServer of [server, sampleServer]) {
    activeServer.close(error => {
      if (error) {
        process.stderr.write(`${error.stack || error}\n`);
        process.exitCode = 1;
      }
    });
    // close() alone only stops new connections; a browser holding a keep-alive
    // socket would keep the event loop -- and the run's teardown -- waiting.
    activeServer.closeAllConnections();
  }
}

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);

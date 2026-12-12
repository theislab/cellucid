/**
 * Cellucid's code cache: a service worker that keeps, in this browser, every
 * file of the app whose address names its bytes, and answers a later visit's
 * request for one from there, without asking the network.
 *
 * Why: a static host answers every file with a short lifetime (GitHub Pages:
 * `Cache-Control: max-age=600`, which cannot be changed there), so a visit
 * ten minutes after the last one asks the server again for each file, a
 * round trip each, though none changed. Every script and stylesheet of the
 * app is requested at an address
 * that names its bytes (`?v=` and the first 12 hex digits of its SHA-256:
 * index.html, CELLUCID_MODULE_VERSIONS), and every file of the page and worker
 * bundles is named by its content (`assets/page/`, `assets/workers/`). Such an
 * address never names other bytes, so its file may be kept for good.
 *
 * What it answers: only GET requests of this site for files under `assets/`
 * at such an address. Everything else, the page itself and every dataset
 * request included, goes to the network as if this worker were not here
 * (where the browser allows it, without reaching this worker at all:
 * `addRoutes`).
 *
 * What it keeps, and why that is safe: a file requested at `?v=<version>` is
 * kept only when its bytes hash to that version. GitHub Pages' CDN ignores
 * the query string, so in the minutes after a deploy it may answer a new
 * version's address with the previous bytes; those are passed on and not
 * kept. A bundle file is named by its content by esbuild, or by the first 12
 * hex digits of a SHA-256 by the generator: a name only one build has, which
 * the host either has or answers with an error (not kept).
 *
 * When: the page registers it once it has loaded and names the files it
 * loads as each finishes loading, which it keeps then; the page is not taken
 * over, and the next visit starts under it.
 *
 * What it keeps is a file's bytes, which its address names; the headers it
 * was answered with are the host's configuration on that day, and no address
 * names them. One of them a later page may depend on: a host may serve the
 * site under `Cross-Origin-Embedder-Policy` (to isolate its pages), and a
 * page under that policy starts a worker only from a script whose own answer
 * declares the policy. A copy kept before the host sent the header would
 * stop every worker of every later visit. So a worker's script leaves this
 * worker, and enters its caches, declaring the policy whatever the host said
 * when it was fetched (`underEmbedderPolicy`); a page that is under no
 * policy starts a worker from such a script as from any other. This worker
 * cannot ask which page it answers: it never sees the page's own answer.
 * The decision record is the developer docs' page 39.
 *
 * The page accepts only a worker of the code its build ships: it registers
 * this file at an address naming the file's own bytes (`v`), and unregisters
 * a worker registered at any other before its code starts (index.html,
 * CELLUCID_PAGE_BOOT).
 *
 * What it forgets: files are kept per build (`cellucid-code-<build id>`, the
 * build id the page's register call names). A file requested under one build
 * and kept under an earlier one is copied into the current build's cache, so
 * the files two builds share are not fetched again. When a build's worker
 * starts, the caches of every build but this one and the newest other are
 * removed: a tab still open on the previous build keeps its files.
 *
 * The page registers it only when it is a deployed site (index.html,
 * CELLUCID_PAGE_BOOT): on this machine the sources change under the page
 * and nothing is kept.
 */

const CACHE_PREFIX = 'cellucid-code-';
const BUILD = new URL(self.location.href).searchParams.get('build') ?? '';
const CACHE = `${CACHE_PREFIX}${BUILD}`;
const SCOPE = new URL(self.registration.scope);
// A file requested at the address naming its bytes.
const VERSION_QUERY = /^\?v=([0-9a-f]{12})$/;
// A worker bundle, named by its content: what a deployed page starts a worker
// from, and what a worker imports by its address.
const WORKER_SCRIPT = /^assets\/workers\/[a-z0-9-]+\.[0-9a-f]{12}\.js$/;
// A file of the page bundle, named by its content.
const PAGE_BUNDLE_FILE = /^assets\/page\/[a-z0-9-]+\.[A-Z2-7]{8}\.js$/;
const EMBEDDER_POLICY = 'Cross-Origin-Embedder-Policy';
// Statuses whose answer has no body: a `Response` of one is made without.
const NULL_BODY_STATUSES = new Set([101, 103, 204, 205, 304]);

self.addEventListener('install', event => {
  // Requests this worker never answers do not reach it, where the browser
  // allows it: dataset reads go straight to the network.
  if (typeof event.addRoutes === 'function' && typeof URLPattern === 'function') {
    event.waitUntil(event.addRoutes([
      {
        condition: {
          urlPattern: new URLPattern({
            protocol: SCOPE.protocol.slice(0, -1),
            hostname: SCOPE.hostname,
            port: SCOPE.port,
            pathname: `${SCOPE.pathname}assets/*`,
          }),
        },
        source: 'fetch-event',
      },
      { condition: { urlPattern: new URLPattern({}) }, source: 'network' },
    ]).catch(() => {}));
  }
  self.skipWaiting();
});

self.addEventListener('activate', event => {
  event.waitUntil((async () => {
    const builds = (await caches.keys()).filter(name => name.startsWith(CACHE_PREFIX) && name !== CACHE);
    // A build id begins with the date its bytes last changed: the newest
    // other is the build a tab may still be open on.
    const keep = builds.sort().at(-1);
    await Promise.all(builds.filter(name => name !== keep).map(name => caches.delete(name)));
  })());
});

// The page that registered this worker names the files it loads, each as it
// finishes loading (index.html, CELLUCID_PAGE_BOOT); each whose address names
// its bytes is kept now, from the browser's HTTP cache where it still has it,
// so the next visit finds it.
// All at once: a browser ends a worker whose event outlasts its limit, and
// what is not kept by then stays unkept (Firefox ends it a minute after the
// event, `dom.serviceWorkers.idle_timeout` and `idle_extended_timeout`, 30 s
// each; Chromium after 5 minutes), while one after another the files take the
// sum of their fetches.
// The page itself is not taken over: what it asks for from now on goes to the
// network as before, and the next visit starts under this worker.
self.addEventListener('message', event => {
  const urls = Array.isArray(event.data?.keep) ? event.data.keep : [];
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE);
    await Promise.all([...new Set(urls)].map(href => keep(cache, href).catch(() => {})));
  })().catch(() => {}));
});

/** Keep the file at `href` when its address names its bytes and they are those bytes. */
async function keep(cache, href) {
  if (typeof href !== 'string') return;
  const address = contentAddress(new URL(href));
  if (address === null || await cache.match(href) !== undefined) return;
  const response = await fetch(href).catch(() => null);
  if (response === null || response.status !== 200 || response.type !== 'basic') return;
  if (address !== true && await versionOf(response.clone()) !== address) return;
  await cache.put(href, underEmbedderPolicy(new URL(href), response));
}

/** `url`'s path below this worker's scope, or null when it is not below it. */
function pathInScope(url) {
  if (url.origin !== SCOPE.origin || !url.pathname.startsWith(SCOPE.pathname)) return null;
  return url.pathname.slice(SCOPE.pathname.length);
}

/**
 * `response` as this worker answers and keeps it for `url`. Any file but a
 * worker's script is `response` itself. A worker's script is an answer this
 * worker writes, with the host's bytes, status and headers, and:
 *
 * - an embedder policy declared: `require-corp` when the host's answer
 *   declared none (a host's own value stands). `require-corp` lets a page
 *   under either isolating policy start the worker, and binds the worker to
 *   nothing it does: it reads other sites with CORS only.
 * - no address of its own. Chromium and WebKit give a worker the address of
 *   the answer it was started from, so a kept answer would give every later
 *   worker the address the first one was asked for at; an answer without
 *   one gives each worker the address it was asked for at in every engine,
 *   fragment included, where what its starter hands it travels
 *   (`assets/js/workers/worker-script.js`).
 */
function underEmbedderPolicy(url, response) {
  const path = pathInScope(url);
  if (path === null || !WORKER_SCRIPT.test(path)) return response;
  // Written here already, as every worker's script this worker keeps is.
  if (response.url === '' && response.headers.has(EMBEDDER_POLICY)) return response;
  const headers = new Headers(response.headers);
  if (!headers.has(EMBEDDER_POLICY)) headers.set(EMBEDDER_POLICY, 'require-corp');
  return new Response(NULL_BODY_STATUSES.has(response.status) ? null : response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}

/** The version a request's address names, `true` for a bundle file, or null. */
function contentAddress(url) {
  const path = pathInScope(url);
  if (path === null || !path.startsWith('assets/')) return null;
  const version = VERSION_QUERY.exec(url.search);
  if (version !== null) return version[1];
  return url.search === '' && (PAGE_BUNDLE_FILE.test(path) || WORKER_SCRIPT.test(path)) ? true : null;
}

async function versionOf(response) {
  const digest = await crypto.subtle.digest('SHA-256', await response.arrayBuffer());
  return [...new Uint8Array(digest, 0, 6)].map(byte => byte.toString(16).padStart(2, '0')).join('');
}

/**
 * The kept file, or the network's answer, kept when it is the bytes its
 * address names; a worker's script under the embedder policy either way
 * (`underEmbedderPolicy`). Whatever this browser's storage refuses (a
 * private window, a full disk), the network answers as if nothing were kept.
 */
async function answer(event, address) {
  const { request } = event;
  const url = new URL(request.url);
  let cache = null;
  try {
    cache = await caches.open(CACHE);
    const here = await cache.match(request.url);
    const kept = here ?? await caches.match(request.url);
    if (kept !== undefined) {
      const answered = underEmbedderPolicy(url, kept);
      // Kept under an earlier build, or without the policy it is answered
      // with: kept here as it is answered now.
      if (here === undefined || answered.headers.has(EMBEDDER_POLICY) !== kept.headers.has(EMBEDDER_POLICY)) {
        event.waitUntil(cache.put(request.url, answered.clone()).catch(() => {}));
      }
      return answered;
    }
  } catch {
    cache = null;
  }
  const fetched = await fetch(request);
  const response = underEmbedderPolicy(url, fetched);
  if (cache !== null && fetched.status === 200 && fetched.type === 'basic') {
    const copy = response.clone();
    event.waitUntil((async () => {
      if (address !== true && await versionOf(copy.clone()) !== address) return;
      await cache.put(request.url, copy);
    })().catch(() => {}));
  }
  return response;
}

self.addEventListener('fetch', event => {
  const { request } = event;
  if (request.method !== 'GET') return;
  const address = contentAddress(new URL(request.url));
  if (address === null) return;
  event.respondWith(answer(event, address));
});

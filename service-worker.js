/**
 * Cellucid's code cache: a service worker that keeps, in this browser, every
 * file of the app whose address names its bytes, and answers a later visit's
 * request for one from there, without asking the network. It also keeps the
 * start page of the build last opened here, and answers it only when the
 * network fails: Cellucid opens with no connection.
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
 * What it answers from this browser: GET requests of this site for files
 * under `assets/` at such an address, and a navigation to the start page whose
 * request failed. A page this site's network answers, with any status, is
 * that answer: this worker passes navigations on, and the browser asks for
 * them while the worker starts (navigation preload), so none waits for it.
 * Everything else, every dataset request included, goes to the network as if
 * this worker were not here (where the browser allows it, without reaching
 * this worker at all: `addRoutes`).
 *
 * The start page: a page that has started asks its own build's worker to keep
 * it (`app/opens-offline.js`). The worker reads it (the browser's HTTP cache
 * has it), keeps every file its build may need with no network
 * (`assets/offline-files.json`, which the page names in a meta element), and
 * keeps the page last: a page kept here has its files. One page is kept, in
 * the cache of its build, so the two go together, and only a page of the
 * worker's own build: a deploy between the visit and the read gives another
 * one, which is not kept. It is kept under this worker's own version, so a
 * worker of other code, which the page would unregister, never answers it.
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
 * over, and the next visit starts under it. Being named to its own build's
 * worker is the one way a file is kept: what a worker answers from the
 * network it passes on, so the worker of an earlier build, which answers a
 * tab's pages for as long as the tab only reloads, never collects the files
 * of the builds deployed meanwhile.
 *
 * A deploy registers a new worker (the build is part of its address), which
 * waits: the worker a page started under answers that page until it closes,
 * and the new one answers from the first visit no page of an earlier build is
 * open (the browser's own order, no `skipWaiting`). A worker replaced while
 * it answers a starting page loses requests in flight: Chromium never
 * answered the reader's script asked for between the new worker's install
 * and its takeover, and the dataset never opened (developer docs 03, the code
 * cache). The waiting worker keeps the files its build's page names, from
 * the earlier build's cache where it has them.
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
 * build id the page's register call names). A file named under one build and
 * kept under an earlier one is copied, so the files two builds share are not
 * fetched again. When a worker starts answering, and each time a page has
 * told it something (a tab that only reloads never lets the next worker
 * start), the caches of other builds are removed but for what is still used
 * (`forgetBuilds`): the build whose worker answers, and the build that holds
 * the kept start page. When this worker answers and no other build holds the
 * page, the cache made last before this one stays instead (cache names are
 * listed in the order they were made; a build id's date does not order two
 * builds of one day): the files this build shares with it are copied from
 * there. The app gives up every one of these caches when this browser has no
 * room for what a person keeps (`assets/js/data/kept/code-cache.js`).
 *
 * The page registers it wherever it runs the page bundle (index.html,
 * CELLUCID_PAGE_BOOT): a deployed site, a package's viewer. The page a
 * working tree's server marks runs its sources, which change under it, and
 * nothing is kept.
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
// The start page, at the two addresses a host answers it at.
const START_PAGES = new Set([SCOPE.pathname, `${SCOPE.pathname}index.html`]);
// What the kept start page is filed under: this worker's own version.
const KEPT_PAGE = `${SCOPE.origin}${SCOPE.pathname}?v=${new URL(self.location.href).searchParams.get('v') ?? ''}`;
// What the page says of itself: its build, and the list of the files it may
// need with no network.
const BUILD_META = /<meta\s+name="cellucid-web-build-id"\s+content="([^"]+)"/;
const OFFLINE_FILES_META = /<meta\s+name="cellucid-offline-files"\s+content="([^"]+)"/;
const EMBEDDER_POLICY = 'Cross-Origin-Embedder-Policy';
// Statuses whose answer has no body: a `Response` of one is made without.
const NULL_BODY_STATUSES = new Set([101, 103, 204, 205, 304]);

self.addEventListener('install', event => {
  // Requests this worker never answers do not reach it, where the browser
  // allows it: dataset reads go straight to the network.
  if (typeof event.addRoutes === 'function' && typeof URLPattern === 'function') {
    const here = pathname => new URLPattern({
      protocol: SCOPE.protocol.slice(0, -1),
      hostname: SCOPE.hostname,
      port: SCOPE.port,
      pathname,
    });
    event.waitUntil(event.addRoutes([
      { condition: { urlPattern: here(`${SCOPE.pathname}assets/*`) }, source: 'fetch-event' },
      ...[...START_PAGES].map(pathname => ({
        condition: { urlPattern: here(pathname), requestMode: 'navigate' },
        source: 'fetch-event',
      })),
      { condition: { urlPattern: new URLPattern({}) }, source: 'network' },
    ]).catch(() => {}));
  }
});

self.addEventListener('activate', event => {
  // A navigation's request goes out while this worker starts.
  event.waitUntil(Promise.resolve(self.registration.navigationPreload?.enable()).catch(() => {}));
  event.waitUntil(forgetBuilds());
});

/** Remove the caches of the builds nothing uses any more (the header, "What it forgets"). */
async function forgetBuilds() {
  const builds = await otherBuilds();
  const holding = await holdingPage(builds);
  const answering = self.registration.active;
  const used = answering === null || answering.scriptURL === self.location.href
    ? [holding ?? builds.at(-1)]
    : [holding, `${CACHE_PREFIX}${new URL(answering.scriptURL).searchParams.get('build') ?? ''}`];
  await Promise.all(builds.filter(name => !used.includes(name)).map(name => caches.delete(name)));
}

/** The caches of the other builds, in the order they were made: the last is the previous build's. */
async function otherBuilds() {
  return (await caches.keys()).filter(name => name.startsWith(CACHE_PREFIX) && name !== CACHE);
}

/** The one of `builds` (cache names) that holds the kept start page, or undefined. */
async function holdingPage(builds) {
  for (const name of builds) {
    if (await (await caches.open(name)).match(KEPT_PAGE) !== undefined) return name;
  }
  return undefined;
}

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
// network, or to the worker it started under, as before, and the next visit
// starts under this worker. A waiting worker keeps them too.
// Once it has started, the page asks for itself to be kept, by its address,
// and is told on the port it sends whether it is (`keepPage`).
self.addEventListener('message', event => {
  const { keep: named, page } = event.data ?? {};
  if (Array.isArray(named)) {
    event.waitUntil((async () => {
      const cache = await caches.open(CACHE);
      const kept = await addressesIn(cache);
      await Promise.all([...new Set(named)].map(href => keep(cache, kept, href).catch(() => {})));
      await forgetBuilds();
    })().catch(() => {}));
  }
  if (typeof page === 'string') {
    const [asked] = event.ports;
    let paused = false;
    // The one thing the page says after it asked: a dataset is being opened.
    asked.onmessage = () => {
      paused = true;
    };
    event.waitUntil(keepPage(page, () => paused)
      // Only this browser's storage throws there (a private window, no room).
      .catch(() => 'refused')
      .then(outcome => asked.postMessage(outcome))
      .then(forgetBuilds)
      .catch(() => {}));
  }
});

/**
 * The addresses `cache` keeps, read at once: a look at each file makes an
 * answer of each, hundreds, while the page starts beside it.
 *
 * @param {Cache} cache
 * @returns {Promise<Set<string>>}
 */
async function addressesIn(cache) {
  return new Set((await cache.keys()).map(({ url }) => url));
}

/**
 * Keep the file at `href` when its address names its bytes and they are
 * those bytes: from another build's cache where it is kept (what two builds
 * share is not fetched again), else from the network.
 *
 * @param {Cache} cache
 * @param {Set<string>} already - What `cache` kept when this pass began (`addressesIn`)
 * @param {string} href
 * @param {RequestInit} [how] - How the network is asked
 * @returns {Promise<boolean>} Whether the file is kept in `cache`
 */
async function keep(cache, already, href, how) {
  if (typeof href !== 'string') return false;
  const address = contentAddress(new URL(href));
  if (address === null) return false;
  if (already.has(href) || await cache.match(href) !== undefined) return true;
  const kept = await caches.match(href);
  if (kept !== undefined) {
    await cache.put(href, underEmbedderPolicy(new URL(href), kept));
    return true;
  }
  const response = await fetch(href, how).catch(() => null);
  if (response === null || response.status !== 200 || response.type !== 'basic') return false;
  // An answer cut short is a file that did not arrive, not a storage that refuses it.
  const bytes = await response.clone().arrayBuffer().catch(() => null);
  if (bytes === null || (address !== true && await versionOf(bytes) !== address)) return false;
  await cache.put(href, underEmbedderPolicy(new URL(href), response));
  return true;
}

/**
 * Keep the start page of this worker's build, read at `href`, and every file
 * it may need with no network; the page last, and then no other build's. The
 * files are asked for one after another, at low priority: what the page asks
 * for meanwhile (a dataset's reads from another host, a worker's script,
 * which a browser asks for at a lower priority still) then shares the link
 * with one file, not with all of them. A page that opens a dataset meanwhile
 * says so (`paused`), and asks again after it: what is kept is not asked for
 * again.
 *
 * Kept without its address, which can name what the visit opened (`?data=`):
 * the page is the same at every query, and a navigation shows its own.
 *
 * @param {string} href - The page's address, as its visit asked for it
 * @param {() => boolean} paused - Whether the page has said to stop for now
 * @returns {Promise<'kept'|'paused'|'unfinished'>} `unfinished`: the network
 *   did not give this build's page or one of its files; the next visit asks
 *   again
 */
async function keepPage(href, paused) {
  const cache = await caches.open(CACHE);
  if (await cache.match(KEPT_PAGE) === undefined) {
    if (!isStartPage(new URL(href))) return 'unfinished';
    const response = await fetch(href, { cache: 'force-cache' }).catch(() => null);
    if (response === null || response.status !== 200 || response.type !== 'basic') return 'unfinished';
    const { status, statusText, headers } = response;
    const html = await response.text().catch(() => '');
    const list = OFFLINE_FILES_META.exec(html)?.[1];
    if (BUILD_META.exec(html)?.[1] !== BUILD || list === undefined) return 'unfinished';
    const listed = new URL(list, SCOPE).href;
    const how = { priority: 'low' };
    const already = await addressesIn(cache);
    if (!await keep(cache, already, listed, how)) return 'unfinished';
    const files = await (await cache.match(listed)).json();
    let missing = false;
    for (const path of files) {
      if (paused()) return 'paused';
      missing = !await keep(cache, already, new URL(path, SCOPE).href, how) || missing;
    }
    if (missing) return 'unfinished';
    await cache.put(KEPT_PAGE, new Response(html, { status, statusText, headers }));
  }
  await Promise.all((await otherBuilds()).map(async name => (await caches.open(name)).delete(KEPT_PAGE)));
  return 'kept';
}

const isStartPage = url => url.origin === SCOPE.origin && START_PAGES.has(url.pathname);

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

async function versionOf(bytes) {
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return [...new Uint8Array(digest, 0, 6)].map(byte => byte.toString(16).padStart(2, '0')).join('');
}

/**
 * The kept file, of whichever build (its address names its bytes), or the
 * network's answer; a worker's script under the embedder policy either way
 * (`underEmbedderPolicy`). Whatever this browser's storage refuses (a
 * private window, a full disk), the network answers as if nothing were kept.
 *
 * The caches are asked at the file's address with a fragment, which they leave
 * out of account: a file asked for at the address of the request that waits,
 * Chromium reads through this worker, and where it frees the worker's memory
 * just before the last byte the request fails. At any other address the
 * browser hands over the file itself (developer docs 38, the code cache).
 */
async function answer(request) {
  const kept = await caches.match(`${request.url}#kept`).catch(() => undefined);
  return underEmbedderPolicy(new URL(request.url), kept ?? await fetch(request));
}

/**
 * The network's answer to a navigation, whatever it is, which the browser
 * asked for while this worker started; the kept start page only when the
 * request failed. Every navigation is answered here, those to other pages
 * too: one left alone would be asked for a second time.
 */
async function answerNavigation(event) {
  const { request } = event;
  try {
    return await event.preloadResponse ?? await fetch(request);
  } catch (error) {
    const page = isStartPage(new URL(request.url))
      ? await caches.match(KEPT_PAGE).catch(() => undefined)
      : undefined;
    if (page === undefined) throw error;
    return page;
  }
}

self.addEventListener('fetch', event => {
  const { request } = event;
  if (request.method !== 'GET') return;
  if (request.mode === 'navigate') {
    event.respondWith(answerNavigation(event));
    return;
  }
  if (contentAddress(new URL(request.url)) !== null) event.respondWith(answer(request));
});

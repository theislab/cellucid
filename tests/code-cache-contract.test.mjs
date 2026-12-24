// The code cache (service-worker.js): a deployed page's service worker keeps
// every file whose address names its bytes and answers later visits from it.
// These contracts run the worker in a stand-in of its global scope and pin
// what it answers, what it keeps, what it refuses to keep and what it forgets,
// and that a worker's script leaves it and enters its caches declaring an
// embedder policy, whatever its host declared when it was fetched. The start
// page is kept with every file it may need, and answered when the network
// fails (`app/opens-offline.js` asks for it).

import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

import { keepForOffline } from '../assets/js/app/opens-offline.js';
import { beginOpening } from '../assets/js/data/opening-progress.js';
import { until } from './helpers/until.mjs';
import { settle } from './helpers/virtual-time.mjs';

const SOURCE = await readFile(new URL('../service-worker.js', import.meta.url), 'utf8');
const SCOPE = 'https://www.cellucid.com/';

const version = text => createHash('sha256').update(text).digest('hex').slice(0, 12);

/**
 * A Cache Storage that keeps responses by URL, per cache name, and leaves a
 * fragment out of account. `looked`: every address looked for.
 */
function cacheStorage() {
  const caches = new Map();
  const looked = [];
  const open = name => {
    if (!caches.has(name)) caches.set(name, new Map());
    const entries = caches.get(name);
    return {
      match: async url => {
        looked.push(url);
        const kept = entries.get(url.split('#')[0]);
        return kept === undefined ? undefined : Object.defineProperty(kept.response.clone(), 'url', { value: kept.address });
      },
      // A kept answer keeps the address it had, as a browser's cache does.
      put: async (url, response) => {
        entries.set(url, {
          address: response.url,
          response: new Response(await response.arrayBuffer(), { status: response.status, headers: response.headers }),
        });
      },
      delete: async url => entries.delete(url),
      keys: async () => [...entries.keys()].map(url => ({ url })),
    };
  };
  return {
    caches,
    looked,
    api: {
      open: async name => open(name),
      keys: async () => [...caches.keys()],
      delete: async name => caches.delete(name),
      match: async url => {
        for (const name of caches.keys()) {
          const kept = await open(name).match(url);
          if (kept !== undefined) return kept;
        }
        return undefined;
      },
    },
  };
}

/**
 * The worker of `build`, with the network answering from `files` (by URL:
 * a file's text, or its text and the headers its host sends), each answer
 * once `answering` has resolved; `connection.on` false: no request is
 * answered. `code`: the version of the worker's own bytes; `beside`: the
 * build whose worker answers the pages open now, when it is not this one.
 */
function startWorker({
  build, code = 'cccccccccccc', beside = build, storage = cacheStorage(), files = new Map(), answering = Promise.resolve(), connection = { on: true },
}) {
  const listeners = new Map();
  const network = [];
  const how = new Map();
  let skipped = 0;
  let preloads = 0;
  let asking = 0;
  let atOnce = 0;
  const address = of => `${SCOPE}service-worker.js?build=${of}&v=${code}`;
  const scope = {
    location: { href: address(build) },
    registration: {
      scope: SCOPE,
      active: { scriptURL: address(beside) },
      navigationPreload: { enable: async () => { preloads += 1; } },
    },
    addEventListener: (type, listener) => listeners.set(type, listener),
    skipWaiting() {
      skipped += 1;
      return Promise.resolve();
    },
    clients: { claim: async () => {} },
  };
  const fetchImpl = async (request, init) => {
    const url = typeof request === 'string' ? request : request.url;
    network.push(url);
    how.set(url, init);
    asking += 1;
    atOnce = Math.max(atOnce, asking);
    await answering;
    // An answer takes a turn, so requests made together are seen together.
    await new Promise(setImmediate);
    asking -= 1;
    if (!connection.on) throw new TypeError('Failed to fetch');
    if (!files.has(url)) return Object.assign(new Response('missing', { status: 404 }), {});
    const file = files.get(url);
    const response = new Response(file.text ?? file, { status: 200, headers: { 'content-type': 'text/javascript', ...file.headers } });
    Object.defineProperty(response, 'type', { value: 'basic' });
    // The network's answer has the address it was asked for at.
    Object.defineProperty(response, 'url', { value: url });
    return response;
  };
  new Function('self', 'caches', 'fetch', 'crypto', 'URLPattern', SOURCE)(
    scope, storage.api, fetchImpl, globalThis.crypto, undefined
  );
  const dispatch = async (type, init) => {
    const waits = [];
    let responded = null;
    const event = {
      ...init,
      waitUntil: promise => waits.push(promise),
      respondWith: promise => {
        responded = promise;
      },
    };
    listeners.get(type)(event);
    const response = responded === null ? null : await responded;
    await Promise.all(waits);
    return response;
  };
  return {
    storage,
    network,
    how,
    files,
    connection,
    preloads: () => preloads,
    // The most requests this worker had waiting for the network at one time.
    atOnce: () => atOnce,
    // A page opened at `url`; `preloadResponse`: what the browser asked for while the worker started.
    navigate: (url, preloadResponse) => dispatch('fetch', { request: { url, method: 'GET', mode: 'navigate' }, preloadResponse }),
    // The app's own question (`keepForOffline`), over a real message channel.
    keepPage: address => keepForOffline({
      codeCache: Promise.resolve({ postMessage: (data, ports) => { void dispatch('message', { data, ports }); } }),
      address,
    }),
    request: url => dispatch('fetch', { request: new Request(url) }),
    install: () => dispatch('install', {}),
    skipped: () => skipped,
    activate: () => dispatch('activate', {}),
    keep: urls => dispatch('message', { data: { keep: urls } }),
  };
}

test('only files of this site whose address names their bytes are answered', async () => {
  const worker = startWorker({ build: '2026-10-29.aaaaaaaa' });
  for (const url of [
    `${SCOPE}`,
    `${SCOPE}index.html`,
    `${SCOPE}assets/img/cellucid-logo.svg`,
    `${SCOPE}assets/js/app/main.js`,
    `${SCOPE}assets/js/app/main.js?v=short`,
    `${SCOPE}assets/js/app/main.js?v=0123456789ab&x=1`,
    `${SCOPE}assets/page/main.js`,
    `${SCOPE}cellucid-web-assets.json`,
    'https://theislab.github.io/cellucid-datasets/anndata/datasets.json',
    'https://example.org/assets/js/app/main.js?v=0123456789ab',
  ]) {
    assert.equal(await worker.request(url), null, url);
  }
  assert.deepEqual(worker.network, [], 'nothing it does not answer is fetched by it');
});

test('a file is answered from this browser once kept, and kept only when its bytes are its address', async () => {
  const main = 'export const a = 1;\n';
  const url = `${SCOPE}assets/js/app/main.js?v=${version(main)}`;
  const worker = startWorker({ build: '2026-10-29.aaaaaaaa', files: new Map([[url, main]]) });
  // Answered from the network it is passed on: only its own build's page names what is kept.
  assert.equal(await (await worker.request(url)).text(), main);
  assert.equal(worker.storage.caches.size, 0);
  await worker.keep([url]);
  worker.network.length = 0;
  worker.storage.looked.length = 0;
  assert.equal(await (await worker.request(url)).text(), main);
  assert.deepEqual(worker.network, [], 'once kept, answered from the cache');
  assert.ok(!worker.storage.looked.includes(url), 'at another address than the request\'s, or Chromium reads the file through the worker');

  // The CDN answers a new version's address with the previous bytes.
  const stale = `${SCOPE}assets/js/app/main.js?v=${version('export const a = 2;\n')}`;
  worker.files.set(stale, main);
  await worker.keep([stale]);
  worker.network.length = 0;
  assert.equal(await (await worker.request(stale)).text(), main, 'passed on');
  assert.deepEqual(worker.network, [stale], 'never kept');

  // A bundle file is named by its content: kept as it is.
  const chunk = `${SCOPE}assets/page/chunk.ABCD2345.js`;
  const bundle = `${SCOPE}assets/workers/decode-worker.0123456789ab.js`;
  worker.files.set(chunk, 'chunk');
  worker.files.set(bundle, 'bundle');
  // An error is never kept.
  const missing = `${SCOPE}assets/page/chunk.ZZZZ2345.js`;
  await worker.keep([chunk, bundle, missing]);
  worker.network.length = 0;
  for (const [address, status] of [[chunk, 200], [bundle, 200], [missing, 404]]) {
    assert.equal((await worker.request(address)).status, status, address);
  }
  assert.deepEqual(worker.network, [missing]);
});

test('the files a visit loaded are kept when the page names them, all at once', async () => {
  const main = 'main';
  const url = `${SCOPE}assets/js/app/main.js?v=${version(main)}`;
  const chunk = `${SCOPE}assets/page/main.ABCDEFGH.js`;
  let answer;
  const answering = new Promise(resolve => { answer = resolve; });
  const worker = startWorker({ build: '2026-10-29.aaaaaaaa', files: new Map([[url, main], [chunk, 'entry']]), answering });
  const kept = worker.keep([url, chunk, chunk, `${SCOPE}assets/img/logo.svg`, 'https://example.org/x.js', 42, 'not a url']);
  // Every file is asked for before the first answer: a worker's event has a
  // time limit, and the files one after another take the sum of their fetches.
  await new Promise(resolve => setTimeout(resolve, 0));
  assert.deepEqual(worker.network.sort(), [chunk, url].sort());
  answer();
  await kept;
  assert.deepEqual(worker.network.sort(), [chunk, url].sort(), 'each file once');
  await worker.request(url);
  await worker.request(chunk);
  assert.deepEqual(worker.network.sort(), [chunk, url].sort(), 'the next visit finds them kept');
});

test('a new build answers and keeps what an earlier one kept, and forgets all but the build deployed last before it', async () => {
  const storage = cacheStorage();
  const shared = `${SCOPE}assets/page/chunk.SHAR2345.js`;
  const files = new Map([[shared, 'shared']]);
  // Deployed in this order: two builds of one day, the later one's hash the smaller.
  for (const build of ['2026-10-01.11111111', '2026-10-15.ffffffff', '2026-10-15.22222222']) {
    await startWorker({ build, storage, files }).keep([shared]);
  }
  const current = startWorker({ build: '2026-10-29.33333333', storage, files });
  await current.activate();
  assert.deepEqual([...storage.caches.keys()], ['cellucid-code-2026-10-15.22222222']);
  assert.equal(await (await current.request(shared)).text(), 'shared');
  await current.keep([shared]);
  assert.deepEqual(current.network, [], 'a file an earlier build kept is not fetched again');
  assert.deepEqual(
    [...storage.caches.keys()].sort(),
    ['cellucid-code-2026-10-15.22222222', 'cellucid-code-2026-10-29.33333333']
  );
});

test('a new build\'s worker waits: the worker a page started under answers it until it closes', async () => {
  const worker = startWorker({ build: '2026-10-29.33333333' });
  await worker.install();
  assert.equal(worker.skipped(), 0);
});

test('a new build\'s worker, waiting while a page of the earlier one is open, keeps the files its page names from the earlier build\'s cache', async () => {
  const storage = cacheStorage();
  const shared = `${SCOPE}assets/page/chunk.SHAR2345.js`;
  const changed = `${SCOPE}assets/page/main.CHNG2345.js`;
  const files = new Map([[shared, 'shared'], [changed, 'changed']]);
  await startWorker({ build: '2026-10-15.22222222', storage, files }).keep([shared]);
  const waiting = startWorker({ build: '2026-10-29.33333333', beside: '2026-10-15.22222222', storage, files });
  await waiting.keep([shared, changed]);
  assert.deepEqual(waiting.network, [changed], 'only what the earlier build did not keep is fetched');
  const keptHere = await storage.api.open('cellucid-code-2026-10-29.33333333');
  assert.equal(await (await keptHere.match(shared)).text(), 'shared');
  assert.equal(await (await keptHere.match(changed)).text(), 'changed');
});

test('a worker\'s script is answered and kept declaring an embedder policy, whenever and however it was kept; no other file is touched', async () => {
  const POLICY = 'cross-origin-embedder-policy';
  const reader = `${SCOPE}assets/workers/anndata-reader-worker.0123456789ab.js`;
  const decode = `${SCOPE}assets/workers/decode-worker.0123456789ab.js`;
  const figure = `${SCOPE}assets/workers/figure-export-worker.0123456789ab.js`;
  const pool = `${SCOPE}assets/workers/data-worker.0123456789ab.js`;
  const gone = `${SCOPE}assets/workers/gunzip-worker.0123456789ab.js`;
  const chunk = `${SCOPE}assets/page/main.ABCDEFGH.js`;
  const module = `${SCOPE}assets/js/app/main.js?v=${version('main')}`;
  const storage = cacheStorage();
  // As a worker of other code kept an answer: the host's own, with its address.
  const asKeptBefore = (build, url, text) => storage.api.open(`cellucid-code-${build}`).then(cache =>
    cache.put(url, Object.defineProperty(
      new Response(text, { status: 200, headers: { 'content-type': 'text/javascript' } }), 'url', { value: url }
    )));
  const keptAt = async (build, url) => (await storage.api.open(`cellucid-code-${build}`)).match(url);
  const policyKept = async (build, url) => (await keptAt(build, url))?.headers.get(POLICY);
  const build = '2026-10-29.33333333';
  const files = new Map([
    // A host that declares no policy.
    [reader, 'reader'], [decode, 'decode'], [chunk, 'entry'], [module, 'main'],
    // A host under a policy of its own.
    [pool, { text: 'pool', headers: { [POLICY]: 'credentialless' } }],
  ]);
  // Kept before, as a host that declared no policy answered them: by an
  // earlier build's worker, and under this build's name by a worker of
  // other code.
  await asKeptBefore('2026-10-15.22222222', figure, 'figure');
  await asKeptBefore('2026-10-15.22222222', chunk, 'entry');
  await asKeptBefore(build, decode, 'decode');
  const worker = startWorker({ build, storage, files });

  // From the network, from an earlier build's cache, from this build's: the
  // bytes as they are, the policy declared, before the page named the file
  // and once it is kept.
  for (const [url, text] of [[reader, 'reader'], [figure, 'figure'], [decode, 'decode']]) {
    for (const visit of ['first', 'next']) {
      if (visit === 'next') await worker.keep([url]);
      const response = await worker.request(url);
      assert.equal(response.status, 200, `${url} ${visit}`);
      assert.equal(response.headers.get(POLICY), 'require-corp', `${url} ${visit}`);
      assert.equal(response.headers.get('content-type'), 'text/javascript', `${url} ${visit}`);
      // No address of its own: a worker started from it has the address it
      // was asked for at, with what its starter hands it.
      assert.equal(response.url, '', `${url} ${visit}`);
      assert.equal(await response.text(), text, `${url} ${visit}`);
    }
  }
  for (const url of [reader, figure]) {
    assert.equal(await policyKept(build, url), 'require-corp', `${url} is kept as it is answered`);
    assert.equal((await keptAt(build, url)).url, '', `${url} is kept as it is answered`);
  }
  assert.deepEqual(worker.network, [reader, reader], 'what was kept before is not fetched again');
  // Named by the page once it has loaded: kept the same way.
  await startWorker({ build: '2026-11-05.44444444', storage, files }).keep([reader, chunk]);
  assert.equal(await policyKept('2026-11-05.44444444', reader), 'require-corp');
  // A host's own policy stands, answered and kept, without the answer's address.
  for (const visit of ['first', 'next']) {
    if (visit === 'next') await worker.keep([pool]);
    const response = await worker.request(pool);
    assert.deepEqual([response.headers.get(POLICY), response.url, await response.text()], ['credentialless', '', 'pool'], visit);
  }
  assert.equal(await policyKept(build, pool), 'credentialless');
  // A worker's script the host does not have is its error, under the policy, and is not kept.
  const missing = await worker.request(gone);
  assert.deepEqual([missing.status, missing.headers.get(POLICY)], [404, 'require-corp']);
  assert.equal(await policyKept(build, gone), undefined);
  // Any other file is answered and kept as its host answered it: the
  // network's answer itself, address and all.
  const fromNetwork = await worker.request(module);
  await worker.keep([chunk, module]);
  assert.deepEqual([fromNetwork.headers.has(POLICY), fromNetwork.url], [false, module]);
  for (const url of [chunk, module]) {
    assert.equal((await worker.request(url)).headers.has(POLICY), false, url);
    assert.equal(await policyKept(build, url), null, url);
  }
});

test('when this browser refuses to keep anything, the network answers', async () => {
  const main = 'main';
  const url = `${SCOPE}assets/js/app/main.js?v=${version(main)}`;
  const refusing = {
    caches: new Map(),
    api: {
      open: async () => {
        throw new DOMException('The operation is insecure.', 'SecurityError');
      },
      keys: async () => [],
      delete: async () => false,
      match: async () => undefined,
    },
  };
  const worker = startWorker({ build: '2026-10-29.aaaaaaaa', storage: refusing, files: new Map([[url, main]]) });
  assert.equal(await (await worker.request(url)).text(), main);
});

/** A build as its host answers it: its page, the list of its files, and the files; `text`: what its entry says. */
function deploy(build, text) {
  const style = 'body {}';
  const entry = `assets/page/main.${text.toUpperCase().padEnd(8, 'A').slice(0, 8)}.js`;
  const reader = 'assets/workers/anndata-reader-worker.0123456789ab.js';
  const list = JSON.stringify([`assets/css/main.css?v=${version(style)}`, entry, reader]);
  const page = `<!doctype html><meta name="cellucid-web-build-id" content="${build}" />`
    + `<meta name="cellucid-offline-files" content="assets/offline-files.json?v=${version(list)}" />${text}`;
  const headers = { 'content-type': 'text/html; charset=utf-8', 'cross-origin-opener-policy': 'same-origin' };
  return {
    page,
    entry: `${SCOPE}${entry}`,
    listed: [`${SCOPE}assets/css/main.css?v=${version(style)}`, `${SCOPE}${entry}`, `${SCOPE}${reader}`],
    list: `${SCOPE}assets/offline-files.json?v=${version(list)}`,
    files: new Map([
      [SCOPE, { text: page, headers }],
      [`${SCOPE}assets/offline-files.json?v=${version(list)}`, list],
      [`${SCOPE}assets/css/main.css?v=${version(style)}`, style],
      [`${SCOPE}${entry}`, text],
      [`${SCOPE}${reader}`, 'reader'],
    ]),
  };
}

test('the start page is kept with every file it may need, and answered only when the network fails', async () => {
  const build = '2026-10-29.aaaaaaaa';
  const site = deploy(build, 'first');
  // The visit opened a link: the page is the same, and what the link names is not kept.
  const address = `${SCOPE}?data=https%3A%2F%2Fexample.org%2Fprivate.h5ad`;
  site.files.set(address, site.files.get(SCOPE));
  const worker = startWorker({ build, files: site.files });
  await worker.activate();
  assert.equal(worker.preloads(), 1, 'a navigation asks the network while the worker starts');

  // Nothing kept yet: a navigation is the network's answer, and its failure when it fails.
  assert.equal(await (await worker.navigate(SCOPE)).text(), site.page);
  worker.connection.on = false;
  await assert.rejects(worker.navigate(SCOPE), TypeError);
  worker.connection.on = true;

  worker.network.length = 0;
  assert.equal(await worker.keepPage(address), 'kept');
  assert.equal(worker.atOnce(), 1, 'one file after another: what the page asks for meanwhile waits for one at most');
  assert.deepEqual(worker.network.toSorted(), [address, site.list, ...site.listed].toSorted(), 'the files no visit had loaded are asked for');
  assert.equal(worker.how.get(address).cache, 'force-cache', 'the page is the one the browser has');
  for (const url of [site.list, ...site.listed]) assert.equal(worker.how.get(url).priority, 'low', 'behind the reads of the page');
  const cache = await worker.storage.api.open(`cellucid-code-${build}`);
  const keys = (await cache.keys()).map(({ url }) => url);
  assert.equal(keys.at(-1), `${SCOPE}?v=cccccccccccc`, 'the page last, once it has its files');
  assert.ok(!keys.some(key => key.includes('private')), 'no address of what was opened');
  worker.network.length = 0;
  worker.storage.looked.length = 0;
  assert.equal(await worker.keepPage(address), 'kept');
  assert.deepEqual(worker.network, [], 'kept once: a later visit asks for nothing');
  assert.ok(!worker.storage.looked.some(url => site.listed.includes(url)), 'and looks at no file while it starts');

  // While the network answers, its answer stands, whatever it is, and the browser's early request is the one used.
  site.files.set(SCOPE, 'a newer page');
  assert.equal(await (await worker.navigate(SCOPE)).text(), 'a newer page');
  assert.equal((await worker.navigate(`${SCOPE}index.html`)).status, 404);
  worker.network.length = 0;
  assert.equal(await (await worker.navigate(SCOPE, Promise.resolve(new Response('early')))).text(), 'early');
  assert.deepEqual(worker.network, [], 'not asked for twice');

  // With no connection: the kept page at any query of the start page, with the host's headers, and its files.
  worker.connection.on = false;
  for (const url of [SCOPE, `${SCOPE}index.html`, `${SCOPE}?dataset=pbmc`]) {
    const failed = Promise.reject(new TypeError('Failed to fetch'));
    failed.catch(() => {});
    for (const early of [undefined, failed]) {
      const answered = await worker.navigate(url, early);
      assert.deepEqual([answered.status, answered.url, await answered.text()], [200, '', site.page], url);
      assert.equal(answered.headers.get('cross-origin-opener-policy'), 'same-origin', url);
    }
  }
  for (const url of site.listed) assert.equal((await worker.request(url)).status, 200, url);
  // Any other page is not the app's: the browser says it cannot be reached.
  for (const url of [`${SCOPE}privacy.html`, `${SCOPE}assets/auth/google.html`]) {
    await assert.rejects(worker.navigate(url), TypeError, url);
  }
});

test('a page is kept only whole and of the worker\'s own build, and what this browser refuses is said', async () => {
  const build = '2026-10-29.aaaaaaaa';
  const offlineOpens = async worker => {
    worker.connection.on = false;
    const opened = await worker.navigate(SCOPE).then(() => true, () => false);
    worker.connection.on = true;
    return opened;
  };
  // One file does not arrive, arrives cut short, or as the bytes of another version (a CDN just after a deploy).
  const cutShort = () => new ReadableStream({
    start: stream => stream.enqueue(new TextEncoder().encode('bo')),
    pull: stream => stream.error(new TypeError('network error')),
  });
  for (const [arrives, file, answer] of [
    ['nothing', 0, undefined], ['another version', 0, 'old {}'], ['half of it', 0, cutShort()], ['half of a bundle file', 1, cutShort()],
  ]) {
    const site = deploy(build, 'first');
    const missing = site.listed[file];
    const bytes = site.files.get(missing);
    if (answer === undefined) site.files.delete(missing);
    else site.files.set(missing, answer);
    const worker = startWorker({ build, files: site.files });
    assert.equal(await worker.keepPage(SCOPE), 'later', arrives);
    assert.equal(await offlineOpens(worker), false, arrives);
    // The rest is kept: the next visit asks for what is missing.
    site.files.set(missing, bytes);
    worker.network.length = 0;
    assert.equal(await worker.keepPage(SCOPE), 'kept', arrives);
    assert.deepEqual(worker.network.toSorted(), [SCOPE, missing].toSorted(), arrives);
    assert.equal(await offlineOpens(worker), true, arrives);
  }
  // A deploy between the visit and the read: the page the host answers now is another build's.
  const deployed = startWorker({ build, files: deploy('2026-11-05.bbbbbbbb', 'second').files });
  assert.equal(await deployed.keepPage(SCOPE), 'later');
  assert.equal(await offlineOpens(deployed), false);
  // No room for the page itself: said, and nothing of it is answered.
  const full = cacheStorage();
  const { open } = full.api;
  full.api.open = async name => {
    const cache = await open(name);
    return {
      ...cache,
      put: async (url, response) => {
        if (url.startsWith(`${SCOPE}?`)) throw new DOMException('Quota exceeded.', 'QuotaExceededError');
        await cache.put(url, response);
      },
    };
  };
  const refusing = startWorker({ build, storage: full, files: deploy(build, 'first').files });
  assert.equal(await refusing.keepPage(SCOPE), 'refused');
  assert.equal(await offlineOpens(refusing), false);
  // What the boot script says without a worker, and a page that runs its sources, which has no code cache.
  assert.equal(await keepForOffline({ codeCache: Promise.resolve('refused'), address: SCOPE }), 'refused');
  assert.equal(await keepForOffline({ codeCache: Promise.resolve('later'), address: SCOPE }), 'later');
  assert.equal(await keepForOffline({ codeCache: undefined, address: SCOPE }), null);
});

test('a dataset that is opened comes first: the page is kept after it, and nothing is asked for twice', async () => {
  const build = '2026-10-29.aaaaaaaa';
  const { files, listed, list } = deploy(build, 'first');
  let answer;
  const worker = startWorker({ build, files, answering: new Promise(resolve => { answer = resolve; }) });
  const asked = () => worker.network.filter(url => listed.includes(url));
  const earlier = beginOpening({ title: 'Suo' });
  const kept = worker.keepPage(SCOPE);
  await settle();
  assert.deepEqual(worker.network, [], 'one under way is waited for');
  earlier.end();
  await until(() => worker.network.includes(SCOPE), 'the page is asked for once nothing opens');
  // Another begins while the page is on its way.
  const later = beginOpening({ title: 'Garcia' });
  await settle();
  answer();
  await until(() => worker.network.includes(list), 'what was on its way arrives');
  await settle();
  assert.deepEqual(asked(), [], 'and nothing after it is asked for');
  later.end();
  assert.equal(await kept, 'kept');
  assert.deepEqual(asked(), listed);
});

test('after a deploy the page kept is the one last opened here, with its own files, under a worker of the same code', async () => {
  const storage = cacheStorage();
  const [first, second] = [deploy('2026-10-15.22222222', 'first'), deploy('2026-10-29.33333333', 'second')];
  const connection = { on: true };
  const files = new Map([...first.files, ...second.files]);
  const older = startWorker({ build: '2026-10-15.22222222', storage, files: new Map(first.files), connection });
  assert.equal(await older.keepPage(SCOPE), 'kept');
  // The new build's worker waits while a page of the earlier one is open; its page was opened under the earlier one.
  const newer = startWorker({ build: '2026-10-29.33333333', beside: '2026-10-15.22222222', storage, files, connection });
  connection.on = false;
  assert.equal(await (await newer.navigate(SCOPE)).text(), first.page, 'until the new page has started, the earlier one opens');
  assert.equal((await newer.request(first.entry)).status, 200);
  connection.on = true;
  assert.equal(await newer.keepPage(SCOPE), 'kept');
  connection.on = false;
  for (const worker of [older, newer]) {
    assert.equal(await (await worker.navigate(SCOPE)).text(), second.page, 'whichever worker answers');
    assert.equal(await (await worker.request(second.entry)).text(), 'second', 'with the files of its own build');
  }
  connection.on = true;

  // Two builds visited since without starting: their caches are newer, and the kept page's files stay.
  for (const build of ['2026-11-01.44444444', '2026-11-02.55555555']) await storage.api.open(`cellucid-code-${build}`);
  const latest = startWorker({ build: '2026-11-03.66666666', storage, connection });
  await latest.activate();
  assert.deepEqual([...storage.caches.keys()], ['cellucid-code-2026-10-29.33333333']);
  connection.on = false;
  assert.equal(await (await latest.navigate(SCOPE)).text(), second.page);
  assert.equal(await (await latest.request(second.entry)).text(), 'second');
  // A worker of other code: the page would unregister it as it starts, and have no worker's scripts.
  const otherCode = startWorker({ build: '2026-11-04.77777777', code: 'dddddddddddd', storage, connection });
  await assert.rejects(otherCode.navigate(SCOPE), TypeError);
});

test('a tab that only reloads, whose worker is an earlier build\'s, keeps that build and the one last opened, however many are deployed', async () => {
  const storage = cacheStorage();
  const first = '2026-10-01.11111111';
  const files = new Map();
  const builds = [first, '2026-10-02.22222222', '2026-10-03.33333333', '2026-10-04.44444444'];
  const names = ['first', 'second', 'third', 'fourth'];
  const answering = startWorker({ build: first, storage, files });
  let last;
  for (const [index, build] of builds.entries()) {
    last = deploy(build, names[index]);
    for (const [url, file] of last.files) files.set(url, file);
    // The tab's worker answers what the new page loads; the new build's own worker, waiting, is told of it.
    await answering.request(last.entry);
    const own = build === first ? answering : startWorker({ build, beside: first, storage, files });
    await own.keep([last.entry]);
    assert.ok(storage.caches.size <= 3, `${build}, told its files only: its own, the answering build's and the kept page's`);
    assert.equal(await own.keepPage(SCOPE), 'kept', build);
    await new Promise(resolve => setTimeout(resolve, 0));
    assert.deepEqual([...storage.caches.keys()], [...new Set([first, build])].map(name => `cellucid-code-${name}`), build);
    assert.equal(storage.caches.get(`cellucid-code-${first}`).has(last.entry), build === first, 'no file of a later build in the earlier one\'s cache');
  }
  answering.connection.on = false;
  assert.equal(await (await answering.navigate(SCOPE)).text(), last.page);
  assert.equal(await (await answering.request(last.entry)).text(), 'fourth');
});

test('where the browser routes requests itself, only the start page\'s navigations and the files under assets/ reach the worker', async () => {
  const routes = [];
  const listeners = new Map();
  class Pattern {
    constructor(init) { Object.assign(this, init); }
  }
  new Function('self', 'caches', 'fetch', 'crypto', 'URLPattern', SOURCE)({
    location: { href: `${SCOPE}service-worker.js?build=a&v=cccccccccccc` },
    registration: { scope: SCOPE, active: null },
    addEventListener: (type, listener) => listeners.set(type, listener),
  }, cacheStorage().api, null, globalThis.crypto, Pattern);
  listeners.get('install')({ addRoutes: async added => { routes.push(...added); }, waitUntil: () => {} });
  assert.deepEqual(
    routes.map(({ condition, source }) => [condition.urlPattern.pathname, condition.requestMode, source]),
    [
      ['/assets/*', undefined, 'fetch-event'],
      ['/', 'navigate', 'fetch-event'],
      ['/index.html', 'navigate', 'fetch-event'],
      [undefined, undefined, 'network'],
    ],
  );
});

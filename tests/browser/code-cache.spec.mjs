/**
 * The code cache (service-worker.js): a deployed page registers it once it
 * has loaded and names each file it loads as it finishes loading; the worker
 * keeps every one whose address names its bytes, and the next visit's requests for them are
 * answered from this browser (`tests/code-cache-contract.test.mjs` pins what
 * it keeps and refuses). A page on this machine registers none: its sources
 * change under it. Every other spec runs without service workers
 * (playwright.config.mjs), since `page.route` cannot see their requests.
 *
 * What it keeps is a file's bytes; the headers a host answers with are its
 * configuration of the day. A host may start serving the site under the
 * isolation headers after a browser kept the code without them, and a page
 * under an embedder policy starts a worker only from a script that declares
 * the policy: so a worker's script leaves the code cache declaring it,
 * whenever it was kept, and a service worker of other code than the page's
 * build ships is unregistered before the page's code starts (a worker's
 * script reaches the registered service worker whether or not it controls
 * the page, and the network once it is unregistered). The page that found
 * it registers no code cache: registering at the scope of a registration
 * still held by the page takes it back, with the other worker active again
 * until the code cache is; the next visit registers it.
 *
 * Playwright's Firefox cannot run the next visit: under its automation
 * protocol (Juggler) a navigation the worker leaves to the network, as this
 * one leaves the page, commits uncontrolled, in every context and from
 * `page.goto` or the page's own navigation alike. The same Firefox build
 * without Playwright, or driven over WebDriver BiDi, starts the next visit
 * under the worker and takes every startup file from it (the developer docs,
 * "Build, run, and deployment", the code cache). Firefox runs the first
 * visit here.
 */
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';

import { expect, test } from './helpers/test.mjs';
import { serveIsolated } from './helpers/isolation.mjs';
import { DEPLOYED_APP_ORIGIN, ENCODED_SAMPLE_CATALOG_URL } from './helpers/origins.mjs';
import { dismissWelcome } from './helpers/welcome.mjs';
import { WORKER_SCRIPTS } from './helpers/worker-scripts.mjs';

test.use({ serviceWorkers: 'allow' });

const INDEX_HTML = readFileSync(new URL('../../index.html', import.meta.url), 'utf8');
const BOOT = /<script id="cellucid-page-boot">([\s\S]*?)<\/script>/.exec(INDEX_HTML)[1];
const STARTUP_FILES = [...BOOT.matchAll(/"(assets\/page\/[^"]+)"/g)].map(match => `/${match[1]}`);
const STYLESHEET = /<link rel="stylesheet" href="(assets\/css\/main\.css\?v=[0-9a-f]{12})"/.exec(INDEX_HTML)[1];
// The code cache is registered at an address naming its own bytes.
const CODE_CACHE_VERSION = createHash('sha256')
  .update(readFileSync(new URL('../../service-worker.js', import.meta.url))).digest('hex').slice(0, 12);
const codeCacheAddress = build => `${DEPLOYED_APP_ORIGIN}/service-worker.js?build=${encodeURIComponent(build)}&v=${CODE_CACHE_VERSION}`;
const registeredWorker = page => page.evaluate(async () => (await navigator.serviceWorker.getRegistration())?.active?.scriptURL ?? null);
const POLICY = 'cross-origin-embedder-policy';
// A service worker of other code, which answers worker scripts without the policy.
const OTHER_SERVICE_WORKER = '/tests/browser/fixtures/service-workers/without-embedder-policy.js';
const DEPLOYED_DATASET_URL = `${DEPLOYED_APP_ORIGIN}/?sampleCatalog=${encodeURIComponent(
  `${DEPLOYED_APP_ORIGIN}/tests/browser/fixtures/catalog/`,
)}&dataset=current-ui`;
const LOCAL_DATASET_URL = `/?sampleCatalog=${ENCODED_SAMPLE_CATALOG_URL}&dataset=current-ui`;

async function openDataset(page, url) {
  await page.goto(url, { waitUntil: 'load' });
  await dismissWelcome(page);
  await expect(page.locator('#dataset-name')).toHaveText('Current UI fixture');
}

/** Every URL the code cache keeps, as path and query. */
function keptFiles(page) {
  return page.evaluate(async () => {
    const kept = [];
    for (const name of await caches.keys()) {
      for (const request of await (await caches.open(name)).keys()) {
        const url = new URL(request.url);
        kept.push(`${url.pathname}${url.search}`);
      }
    }
    return kept;
  });
}

/** A deployed page's first visit: it registers the code cache and keeps its code. */
async function firstVisit(page) {
  await openDataset(page, DEPLOYED_DATASET_URL);
  // Registered once the page loaded, for this build; the page is not taken over.
  const build = await page.locator('meta[name="cellucid-web-build-id"]').getAttribute('content');
  await expect.poll(() => registeredWorker(page)).toBe(codeCacheAddress(build));
  expect(await page.evaluate(() => navigator.serviceWorker.controller)).toBe(null);
  // Every startup file and the stylesheet are kept, under this build's cache.
  await expect.poll(() => keptFiles(page)).toEqual(expect.arrayContaining([...STARTUP_FILES, `/${STYLESHEET}`]));
  expect(await page.evaluate(() => caches.keys())).toEqual([`cellucid-code-${build}`]);
  // A dataset request of this site is not the cache's: it is never kept.
  expect((await keptFiles(page)).filter(path => path.startsWith('/tests/'))).toEqual([]);
}

test('a deployed page keeps its code in this browser, and its next visit takes it from there', async ({ page, browserName }) => {
  await test.step('a deployed page keeps its code in this browser, under its build', async () => {
    await firstVisit(page);
  });

  // Playwright's Firefox (Juggler) leaves a navigation the service worker does
  // not answer uncontrolled; the same build without Playwright or over
  // WebDriver BiDi does not (see the header of this file). It runs the first
  // visit only.
  if (browserName === 'firefox') return;

  await test.step('the next visit of a deployed page takes its code from this browser', async () => {
    // The next visit starts under the worker, which answers every startup file
    // (`workerStart` marks it in Chromium and WebKit; Firefox 153 leaves it 0
    // for a file its worker answered, so it would need another witness).
    await openDataset(page, DEPLOYED_DATASET_URL);
    expect(await page.evaluate(() => navigator.serviceWorker.controller !== null)).toBe(true);
    const answered = await page.evaluate(files => performance.getEntriesByType('resource')
      .filter(entry => files.includes(new URL(entry.name).pathname))
      .map(entry => ({ path: new URL(entry.name).pathname, viaWorker: entry.workerStart > 0 })), STARTUP_FILES);
    expect(answered.map(({ path }) => path).sort()).toEqual([...STARTUP_FILES].sort());
    expect(answered.filter(({ viaWorker }) => !viaWorker)).toEqual([]);
    // A dataset request of this site is not the cache's: it is never kept.
    expect((await keptFiles(page)).filter(path => path.startsWith('/tests/'))).toEqual([]);
    // A worker started from a kept script has the address it is asked for
    // at, each time: what its starter hands it is in the fragment.
    for (const fragment of ['handed=%7B%22first%22%3A1%7D', 'handed=%7B%22second%22%3A2%7D']) {
      expect(await fragmentAWorkerReads(page, fragment)).toBe(`#${fragment}`);
    }
  });
});

/** The page's reader worker (the dataset is read there), once the page has started it. */
async function readerWorker(page) {
  const script = `${DEPLOYED_APP_ORIGIN}${WORKER_SCRIPTS.get('annDataReaderWorker').bundle}`;
  const reader = () => page.workers().find(worker => worker.url().split('#')[0] === script);
  await expect.poll(() => reader() !== undefined).toBe(true);
  return reader();
}

/**
 * Whether a worker started from inside `worker`, from the decode worker's
 * script as the reader's decode pool starts its own, runs: it answers a
 * message. A script the engine refuses fires `error` instead.
 */
function startsItsOwnWorker(worker) {
  return worker.evaluate(script => new Promise(resolve => {
    const nested = new Worker(new URL(script, self.location.origin), { type: 'module' });
    nested.onmessage = event => {
      nested.terminate();
      resolve(event.data.id === 7 ? 'answers' : 'answers something else');
    };
    nested.onerror = event => resolve(`refused: ${event.message ?? ''}`);
    nested.postMessage({ id: 7, kind: 'a kind no decode worker has', description: {}, input: new Uint8Array(1) });
  }), WORKER_SCRIPTS.get('decodeWorker').bundle);
}

/**
 * The address a worker reads as its own when the page starts it from the
 * reader's script at `#<fragment>`: what a starter hands its workers travels
 * in the fragment (`assets/js/workers/worker-script.js`), so a worker started
 * from a kept script must have the address it was asked for at.
 */
async function fragmentAWorkerReads(page, fragment) {
  const script = `${DEPLOYED_APP_ORIGIN}${WORKER_SCRIPTS.get('annDataReaderWorker').bundle}`;
  const started = page.waitForEvent('worker', worker => worker.url().split('#')[0] === script);
  await page.evaluate(address => {
    window.__fragmentWorker = new Worker(address, { type: 'module' });
  }, `${script}#${fragment}`);
  const read = await (await started).evaluate(() => self.location.hash);
  await page.evaluate(() => window.__fragmentWorker.terminate());
  return read;
}

/** Each worker script the code cache keeps, with the embedder policy its kept answer declares and the address that answer has. */
function keptWorkerScripts(page) {
  return page.evaluate(async policy => {
    const kept = [];
    for (const name of await caches.keys()) {
      const cache = await caches.open(name);
      for (const request of await cache.keys()) {
        const { pathname } = new URL(request.url);
        if (/^\/assets\/workers\/[^/]+\.[0-9a-f]{12}\.js$/.test(pathname)) {
          const answer = await cache.match(request);
          kept.push({ path: pathname, policy: answer.headers.get(policy), address: answer.url });
        }
      }
    }
    return kept;
  }, POLICY);
}

test('code kept from a host that sent no isolation headers starts its workers there, and when the host sends them', async ({ page, context, browserName }) => {
  const reader = WORKER_SCRIPTS.get('annDataReaderWorker').bundle;

  await test.step('a host that sends none: the code is kept, each worker script declaring the policy the host did not', async () => {
    await serveIsolated(context, false);
    await firstVisit(page);
    expect(await page.evaluate(() => globalThis.crossOriginIsolated)).toBe(false);
    await expect.poll(async () => (await keptWorkerScripts(page)).map(({ path }) => path)).toContain(reader);
    // Kept as it is answered: under the policy, and with no address of its
    // own for a worker started from it to take.
    expect((await keptWorkerScripts(page)).filter(({ policy, address }) => policy !== 'require-corp' || address !== '')).toEqual([]);
  });

  await test.step('the next visit there starts the reader from the kept script, and the reader its own workers', async () => {
    await openDataset(page, DEPLOYED_DATASET_URL);
    expect(await page.evaluate(() => globalThis.crossOriginIsolated)).toBe(false);
    const worker = await readerWorker(page);
    // The host sends no policy: one on the worker's own address is the code
    // cache's answer. Playwright's Firefox leaves the page uncontrolled (the
    // header of this file), so the reader asks the network.
    if (browserName !== 'firefox') {
      expect(await worker.evaluate(async policy => (await fetch(self.location.href.split('#')[0])).headers.get(policy), POLICY))
        .toBe('require-corp');
    }
    expect(await startsItsOwnWorker(worker)).toBe('answers');
  });

  await test.step('the host starts sending the headers: the page is isolated, and every worker starts', async () => {
    await serveIsolated(context, true);
    await openDataset(page, DEPLOYED_DATASET_URL);
    expect(await page.evaluate(() => globalThis.crossOriginIsolated)).toBe(true);
    expect(await startsItsOwnWorker(await readerWorker(page))).toBe('answers');
  });
});

test('a service worker of other code is unregistered before an isolated page starts, the page starts its workers, and the next visit registers the code cache', async ({ page, context }) => {
  await serveIsolated(context, true);
  // A browser that visited when the site registered other code: that worker
  // answers the whole application, and a worker's script without the policy.
  await page.goto(`${DEPLOYED_APP_ORIGIN}/_cellucid/health`);
  await page.evaluate(async script => {
    await navigator.serviceWorker.register(script, { scope: '/' });
    await navigator.serviceWorker.ready;
  }, OTHER_SERVICE_WORKER);
  await expect.poll(() => registeredWorker(page)).toBe(`${DEPLOYED_APP_ORIGIN}${OTHER_SERVICE_WORKER}`);
  await page.addInitScript(() => {
    window.__registrations = [];
    const register = navigator.serviceWorker.register.bind(navigator.serviceWorker);
    navigator.serviceWorker.register = (...args) => {
      window.__registrations.push(String(args[0]));
      return register(...args);
    };
  });

  await test.step('the visit that finds it: unregistered, the workers start, and no code cache is registered', async () => {
    await openDataset(page, DEPLOYED_DATASET_URL);
    expect(await page.evaluate(() => globalThis.crossOriginIsolated)).toBe(true);
    expect(await startsItsOwnWorker(await readerWorker(page))).toBe('answers');
    // The page was loaded once.
    expect(await page.evaluate(() => performance.getEntriesByType('navigation')[0].type)).toBe('navigate');
    // The boot script decides in a load listener, which has run by now; a
    // task later, nothing was asked for, and nothing is registered.
    await page.evaluate(() => new Promise(resolve => setTimeout(resolve, 0)));
    expect(await page.evaluate(() => window.__registrations)).toEqual([]);
    expect(await registeredWorker(page)).toBe(null);
  });

  await test.step('the next visit registers the code cache, and starts its workers', async () => {
    await openDataset(page, DEPLOYED_DATASET_URL);
    expect(await startsItsOwnWorker(await readerWorker(page))).toBe('answers');
    const build = await page.locator('meta[name="cellucid-web-build-id"]').getAttribute('content');
    await expect.poll(() => registeredWorker(page)).toBe(codeCacheAddress(build));
  });
});

test('a page on this machine registers no code cache', async ({ page }) => {
  await page.addInitScript(() => {
    window.__registrations = [];
    const register = navigator.serviceWorker.register.bind(navigator.serviceWorker);
    navigator.serviceWorker.register = (...args) => {
      window.__registrations.push(String(args[0]));
      return register(...args);
    };
  });
  await openDataset(page, LOCAL_DATASET_URL);
  // The boot script asks for its registration in a load listener, which has
  // run by now; a task later, nothing was asked for.
  await page.evaluate(() => new Promise(resolve => setTimeout(resolve, 0)));
  expect(await page.evaluate(() => window.__registrations)).toEqual([]);
  expect(await page.evaluate(async () => (await navigator.serviceWorker.getRegistrations()).length)).toBe(0);
});

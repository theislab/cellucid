import { expect, test } from './helpers/test.mjs';

import { ENCODED_SAMPLE_CATALOG_URL } from './helpers/origins.mjs';
import { whenStartupCodeLoaded } from './helpers/dataset-ready.mjs';
import { expectStarted } from './helpers/start.mjs';
import { takeSteps, waitForHistory } from './helpers/state-history.mjs';
import { WORKER_SCRIPTS } from './helpers/worker-scripts.mjs';

const DATASET_URL =
  `/?sampleCatalog=${ENCODED_SAMPLE_CATALOG_URL}&dataset=current-ui`;

test('a module that fails to download says so instead of starting forever', async ({
  page,
}) => {
  // Any module of the graph will do; one deep in it shows that a nested
  // dependency, not only main.js itself, reaches the watch. Its URL names its
  // bytes (index.html, CELLUCID_MODULE_VERSIONS).
  await page.route('**/assets/js/utils/deadline.js?v=*', route => route.abort());
  // Opened from an agent's approval link and a GitHub sign-in's callback at once.
  await page.goto(`${DATASET_URL}#view=2&cellucid_connect=ABCD-EFGH&cellucid_github_auth=1&cellucid_github_token=SECRET`, {
    waitUntil: 'domcontentloaded',
  });

  const status = page.locator('#data-source-status');
  await expect(status).toHaveText(
    'Cellucid could not load its code: a request for one of its files failed. ' +
      'Check the network connection, then reload this page.',
  );
  await expect(status).toHaveAttribute('role', 'alert');
  await expect(status).toHaveClass(/\berror\b/);
  await expect(page.locator('html')).toHaveAttribute(
    'data-code-load-failed',
    'true',
  );
  // The app cannot run, so the startup failure screen says so over it, with
  // the file that failed folded under Details.
  const failure = page.locator('#cellucid-startup-failure');
  await expect(failure).toBeVisible();
  await expect(failure).toHaveAttribute('data-failure', 'code');
  await expect(failure).toHaveAttribute('data-code-failure', 'download');
  await expect(failure.locator('.brand-title')).toHaveText('Cellucid could not load');
  await expect(failure.locator('.brand-details-text')).toContainText('did not download');
  await expect(failure.getByRole('link', { name: 'Try again' })).toBeVisible();
  await expect(failure).toBeFocused();
  // No module ran, and the head's classic scripts still took the connect code and the sign-in's answer out of the
  // address, each to its own reader: the connect code first, which takes only its own part, then the sign-in's
  // whole fragment.
  expect(await page.evaluate(() => ({
    hash: window.location.hash,
    connect: window.cellucidConnectFragment,
    signIn: window.cellucidGitHubSignIn,
  }))).toEqual({
    hash: '',
    connect: 'ABCD-EFGH',
    signIn: { answer: 'view=2&cellucid_github_auth=1&cellucid_github_token=SECRET', startedHere: false },
  });

  // In a notebook's cell the screen leaves the keyboard with the page around it.
  await page.route('**/notebook.html', route => route.fulfill({
    contentType: 'text/html',
    body: `<label>Next cell <input></label><iframe src="${DATASET_URL.replaceAll('&', '&amp;')}" width="900" height="600"></iframe>`,
  }));
  await page.goto('/notebook.html', { waitUntil: 'commit' });
  const cell = page.getByLabel('Next cell');
  await cell.focus();
  await expect(page.frameLocator('iframe').locator('#cellucid-startup-failure')).toBeVisible();
  await page.keyboard.type('adata.obs');
  await expect(cell).toHaveValue('adata.obs');
});

const ANALYSIS_CODE = '**/assets/js/app/analysis/comparison-module.js?v=*';
const ENGINE_CODE = '**/assets/js/app/compute/engine.js?v=*';
const ENTRY_CODE = '**/assets/js/app/main.js?v=*';
const ANALYSIS_FAILED = 'The analysis tools could not load';

/**
 * Hold every request for `pattern` until `release()` fails it, as a
 * connection that drops would, or `answer()` lets it through: `requested`
 * resolves with the first one's URL.
 */
async function holdCode(page, pattern) {
  const held = [];
  let seen;
  const requested = new Promise(resolve => { seen = resolve; });
  await page.route(pattern, route => {
    held.push(route);
    seen(route.request().url());
  });
  return {
    requested,
    async release() {
      // A request the leaving page stopped itself (WebKit) is handled already.
      await Promise.all(held.splice(0).map(route => route.abort('connectionfailed').catch(() => {})));
      // Later requests (the next page's) load.
      await page.unroute(pattern);
    },
    async answer() {
      await Promise.all(held.splice(0).map(route => route.continue().catch(() => {})));
      await page.unroute(pattern);
    },
  };
}

/**
 * What the page says once the load of `url`, under way, has failed and
 * every continuation of that failure has run: the page imports the same
 * address (it joins the same load), and reports a task after its own import
 * fails. `reported` resolves with what it says.
 */
async function armFailureReport(page, url) {
  let report;
  const reported = new Promise(resolve => { report = resolve; });
  await page.exposeFunction('__reportAfterCodeFailure', said => report(said));
  await page.evaluate(address => {
    void import(address).catch(() => setTimeout(() => window.__reportAfterCodeFailure({
      codeLoadFailed: document.documentElement.dataset.codeLoadFailed ?? null,
      notifications: [...document.querySelectorAll('.notification-center .notification-message')].map(node => node.textContent),
    }), 0));
  }, url);
  return { reported };
}

/** The start has gone past taking up the analysis code (`main.js`), which it opens its dataset after. */
function analysisTakenUp(page) {
  return expect(page.locator('html')).toHaveAttribute('data-startup-phase', /^(dataset|positions|session|ready)$/);
}

function consoleErrors(page) {
  const errors = [];
  page.on('console', message => {
    if (message.type() === 'error') errors.push(message.text());
  });
  return errors;
}

test('analysis tools that do not load say so', async ({ page }) => {
  const errors = consoleErrors(page);
  const analysis = await holdCode(page, ANALYSIS_CODE);
  await page.goto(DATASET_URL, { waitUntil: 'domcontentloaded' });
  await analysis.requested;
  await analysisTakenUp(page);
  await analysis.release();
  await expect(page.locator('.notification-center .notification-message', { hasText: ANALYSIS_FAILED })).toHaveCount(1);
  expect(errors.filter(text => text.includes(ANALYSIS_FAILED))).toHaveLength(1);
});

test('the page says that the code it loads behind its first view has arrived once all of it has, Compute\'s engine as well as the analysis tools', async ({ page }) => {
  const errors = consoleErrors(page);
  const engine = await holdCode(page, ENGINE_CODE);
  await page.goto(DATASET_URL, { waitUntil: 'domcontentloaded' });
  await engine.requested;
  await page.waitForFunction(() => window._comparisonModule !== undefined);
  await expect(page.locator('html')).not.toHaveAttribute('data-code-arrived', /.*/);
  await engine.answer();
  await whenStartupCodeLoaded(page);
  expect(errors).toEqual([]);
});

/**
 * Wait until the page hears the end of each worker it runs (`workers/worker-script.js` `watchEnd`): each holds its lock,
 * which Chromium grants once its storage answers, and the thread that started it waits for that lock.
 */
async function whenWorkersWatched(page) {
  await expect.poll(async () => {
    const waited = await page.evaluate(async () => {
      const { held, pending } = await navigator.locks.query();
      const names = locks => locks.map(({ name }) => name).filter(name => name.startsWith('cellucid-worker/'));
      return names(pending).filter(name => names(held).includes(name)).length;
    });
    return page.workers().length - waited;
  }).toBe(0);
}

test('a file reader that ends without a word is noticed: the next read starts a new one, which shows the gene', async ({ page }) => {
  const errors = consoleErrors(page);
  await page.goto(DATASET_URL, { waitUntil: 'domcontentloaded' });
  await expectStarted(page);
  await expect(page.locator('#dataset-name')).toHaveText('Current UI fixture');
  await waitForHistory(page);
  const script = WORKER_SCRIPTS.get('annDataReaderWorker').source;
  const readers = () => page.workers().filter(worker => new URL(worker.url()).pathname === script);
  await expect.poll(() => readers().length).toBeGreaterThan(0);
  await whenWorkersWatched(page);
  // Each ends as the browser may end a worker for memory: no event reaches the page.
  await Promise.all(readers().map(async reader => {
    const ended = new Promise(resolve => reader.once('close', resolve));
    await reader.evaluate(() => self.close()).catch(() => {});
    await ended;
  }));
  const steps = () => page.evaluate(() => window._cellucidHistories.current().active.steps.size);
  const before = await steps();
  await takeSteps(page, [['color.by', { field: { source: 'var', key: 'CD3E' } }]]);
  expect(await steps()).toBe(before + 1);
  expect(readers().length).toBeGreaterThan(0);
  expect(errors).toEqual([]);
});

// The same for every other worker, here the pool's (`workers/worker-script.js` `startWorker`): a worker that ends with
// no event of the browser leaves nothing waiting, and the next run starts the pool again.
test('a pool worker that ends without a word is noticed: nothing waits on it, and the next run starts the pool again', async ({ page }) => {
  const pageErrors = [];
  page.on('pageerror', error => pageErrors.push(error.message));
  await page.goto(DATASET_URL, { waitUntil: 'domcontentloaded' });
  await expect(page.locator('#dataset-name')).toHaveText('Current UI fixture');
  const run = () => page.evaluate(async () => {
    const { runKernel } = await import('/assets/js/app/worker-pool/kernel-run.js');
    const { makeStream } = await import('/assets/js/numerics/rng.js');
    const program = (await (await import('/assets/js/numerics/programs/index.js')).loadPrograms()).find(each => each.id === 'matrix-totals');
    const [example] = program.examples;
    try {
      const { made } = await runKernel(program, { params: example.params, inputs: example.inputs(makeStream(1)) });
      return { workers: made.workers };
    } catch (error) {
      return { failed: String(error?.message ?? error), code: error?.code ?? null };
    }
  });
  // The pool's workers, started and waiting for work (a run's gang ends its own once it is over).
  await page.evaluate(async () => {
    const { getWorkerPool } = await import('/assets/js/app/worker-pool/worker-pool.js');
    await getWorkerPool().init();
  });
  const members = () => page.workers().filter(worker => /\/pool-worker\./.test(new URL(worker.url()).pathname));
  await expect.poll(() => members().length).toBeGreaterThan(0);
  await whenWorkersWatched(page);
  await Promise.all(members().map(async member => {
    const ended = new Promise(resolve => member.once('close', resolve));
    await member.evaluate(() => self.close()).catch(() => {});
    await ended;
  }));
  // A run asked as the end is heard fails saying so; one asked after it starts a new pool.
  const next = await run();
  if (next.failed !== undefined) {
    expect(next).toEqual({ code: 'worker-failed', failed: expect.stringContaining('stopped without a word') });
    expect((await run()).workers).toBeGreaterThan(0);
  } else {
    expect(next.workers).toBeGreaterThan(0);
  }
  expect(pageErrors).toEqual([]);
});

// The page takes up its analysis code as its start reaches the dataset
// (`main.js`, once the interface is built), and its own code at once (the
// code-load watch).
const CASES = [
  ['its analysis tools', ANALYSIS_CODE, analysisTakenUp],
  ['its own code', ENTRY_CODE, async () => {}],
];

// What shows a page asked to leave that it stays: the person acts on it, or
// the browser reports the navigation failed (Chromium, at Stay on the question
// of unkept work).
const STAYS = [
  ['a key pressed', page => page.keyboard.press('Shift')],
  ['a navigation that failed', page => page.evaluate(() => window.navigation.dispatchEvent(new Event('navigateerror')))],
];

for (const [what, pattern, started] of CASES) {
  test(`a page reloaded while ${what} load says nothing of the load its leaving stopped`, async ({ page }) => {
    const errors = consoleErrors(page);
    const code = await holdCode(page, pattern);
    await page.goto(DATASET_URL, { waitUntil: 'domcontentloaded' });
    const url = await code.requested;
    await started(page);
    const { reported } = await armFailureReport(page, url);
    // The reload's request is answered only once the page it leaves has met
    // the failed load: until then that page is the one shown.
    let said = null;
    let reloading = false;
    await page.route(address => address.pathname === '/', async route => {
      if (reloading || !route.request().isNavigationRequest()) return route.fallback();
      reloading = true;
      await code.release();
      said = await reported;
      return route.continue();
    });
    await page.reload({ waitUntil: 'domcontentloaded' });
    expect(said).toEqual({ codeLoadFailed: null, notifications: [] });
    expect(errors.filter(text => text.includes(ANALYSIS_FAILED))).toEqual([]);
  });

  for (const [how, stay] of STAYS) test(`a page that stays after it was asked to leave (${how}) says that ${what} did not load`, async ({ page }) => {
    const code = await holdCode(page, pattern);
    await page.goto(DATASET_URL, { waitUntil: 'domcontentloaded' });
    const url = await code.requested;
    await started(page);
    const { reported } = await armFailureReport(page, url);
    // A navigation that does not happen (stopped, a download, declined at the
    // question of unkept work) begins as one that does.
    await page.evaluate(() => window.dispatchEvent(new Event('beforeunload')));
    await code.release();
    expect(await reported).toEqual({ codeLoadFailed: null, notifications: [] });
    // The page shows it stays, and the failure is said.
    await stay(page);
    if (pattern === ENTRY_CODE) {
      await expect(page.locator('#cellucid-startup-failure')).toHaveAttribute('data-code-failure', 'download');
    } else {
      await expect(page.locator('.notification-center .notification-message', { hasText: ANALYSIS_FAILED })).toHaveCount(1);
    }
  });
}

// A sign-in at another site leaves two entries of one address in the tab. Back from the second to the first loads the page
// in Chromium and Firefox; WebKit keeps the page that stands there and stops for good what it still loads. What stood at
// the first entry does not matter, so it is a page of a line: each test opens the app once before Back and once after.
// The page asks the server about its build before it says that a load failed. That answer comes here just as WebKit has told
// the page of the Back, and before the reload the page answers it with has begun: from the Back on the page knows that it goes.
for (const [part, code] of [['the start\'s own code', ENTRY_CODE], ['the analysis tools', ANALYSIS_CODE], ['a module the analysis tools import', /\/assets\/js\/app\/analysis\/stats\/multi-variable-analysis\.js\?v=/], ['Compute\'s engine', ENGINE_CODE]]) {
  test(`Back to the page's own address while ${part} is on its way brings all of the page's code`, async ({ page }) => {
    const errors = consoleErrors(page);
    await page.addInitScript(() => {
      const { fetch } = window;
      // A task after every listener of the page has heard of the Back.
      const told = new Promise(resolve => { window.addEventListener('popstate', () => setTimeout(resolve, 0), { capture: true }); });
      window.fetch = (input, options) => (input === window.location.pathname && options?.cache === 'no-store'
        ? told.then(() => ({ ok: true, text: async () => document.querySelector('meta[name="cellucid-web-build-id"]').outerHTML }))
        : fetch(input, options));
    });
    const address = `${DATASET_URL}#view=2`;
    await page.route(url => url.pathname === '/', route => route.fulfill({ contentType: 'text/html', body: 'Left for elsewhere.' }), { times: 1 });
    await page.route('https://elsewhere.invalid/**', route => route.fulfill({
      contentType: 'text/html', body: '<script>location.replace(new URLSearchParams(location.search).get("back"))</script>',
    }));
    const held = await holdCode(page, code);
    await page.goto(address);
    await page.evaluate(() => location.assign(`https://elsewhere.invalid/?${new URLSearchParams({ back: location.href })}`));
    await held.requested;
    await page.goBack({ waitUntil: 'commit' });
    await held.answer();
    await whenStartupCodeLoaded(page);
    await expect(page.locator('#dataset-name')).toHaveText('Current UI fixture');
    expect(errors).toEqual([]);
  });
}

test('a page shown again from the back/forward cache before its code was in is loaded anew; one that has it stays as it is', async ({ page }) => {
  const shownAgain = () => page.evaluate(() => { window.sameDocument = true; window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true })); });
  const held = await holdCode(page, ANALYSIS_CODE);
  await page.goto(DATASET_URL, { waitUntil: 'domcontentloaded' });
  await held.requested;
  const anew = page.waitForEvent('framenavigated', frame => frame === page.mainFrame());
  await shownAgain();
  await anew;
  await held.answer();
  await whenStartupCodeLoaded(page);
  expect(await page.evaluate(() => window.sameDocument)).toBeUndefined();
  await shownAgain();
  await expect(page.locator('#dataset-name')).toHaveText('Current UI fixture');
  expect(await page.evaluate(() => window.sameDocument)).toBe(true);
});

// A worker's script is a load the page's leaving stops too (`workers/worker-script.js` `startWorker`): WebKit fails
// a worker still loading its code as the navigation starts, while the page it leaves still runs.
test('a page reloaded while a plot\'s worker loads its code says nothing of the load its leaving stopped', async ({ page }) => {
  const errors = consoleErrors(page);
  const pageErrors = [];
  page.on('pageerror', error => pageErrors.push(error.message));
  await page.goto(DATASET_URL, { waitUntil: 'domcontentloaded' });
  await expect(page.locator('#dataset-name')).toHaveText('Current UI fixture');
  // The point worker's code is held until the page is left, so the reload begins while it loads.
  let release;
  const released = new Promise(resolve => { release = resolve; });
  let asked;
  const requested = new Promise(resolve => { asked = resolve; });
  await page.route(/\/point-raster-worker\.js/, async route => {
    asked();
    await released;
    await route.continue().catch(() => {});
  });
  // A box plot with its points, drawn by the application's own plot code: its point worker starts.
  await page.evaluate(async () => {
    const box = (await import('/assets/js/app/analysis/plots/types/boxplot.js')).default;
    const values = Float32Array.from({ length: 4000 }, (_, i) => Math.sin(i) * 3 + 1);
    const div = document.createElement('div');
    div.style.cssText = 'position:fixed;left:0;top:0;width:600px;height:420px';
    document.body.appendChild(div);
    const pageData = [{ pageId: 'a', pageName: 'A', values, cellCount: values.length, variableInfo: { key: 'G', name: 'G', kind: 'continuous' } }];
    void box.render(pageData, { ...box.defaultOptions, showPoints: 'all' }, div, null).catch(error => console.error(`point-raster-worker: ${error.message}`));
  });
  await requested;
  await page.reload({ waitUntil: 'domcontentloaded' });
  release();
  await expect(page.locator('#dataset-name')).toHaveText('Current UI fixture');
  expect(pageErrors).toEqual([]);
  expect(errors.filter(text => text.includes('point-raster-worker'))).toEqual([]);
});

// The worker pool starts its workers on its own schedule, one a frame (`app/worker-pool/worker-pool.js`): after a
// kernel's run, its closed gang's workers are started again over the frames that follow. A page being left starts
// none of them (`utils/page-leave.js` `untilPageStays`): its leaving would only stop each load, and WebKit reports a
// worker's script refused meanwhile (a host that answers the next page under other isolation headers) as an error of
// the page itself. A navigation that does not happen begins as one that does (`beforeunload`), so the case asks the
// page to leave at once after a run, as a person who reloads as soon as the result is in, and then stays.
test.describe('the pool of a page asked to leave', () => {
  test.use({ device: { hardwareConcurrency: 10 } });

  test('starts none of its workers again until the page shows it stays, then every one', async ({ page }) => {
    const pageErrors = [];
    page.on('pageerror', error => pageErrors.push(error.message));
    await page.goto(DATASET_URL, { waitUntil: 'domcontentloaded' });
    await expect(page.locator('#dataset-name')).toHaveText('Current UI fixture');
    const seen = await page.evaluate(async () => {
      const Started = globalThis.Worker;
      let started = 0;
      globalThis.Worker = class extends Started {
        constructor(script, options) {
          if (String(script).includes('pool-worker')) started++;
          super(script, options);
        }
      };
      const frames = count => new Promise(resolve => {
        const next = () => (count-- === 0 ? resolve() : requestAnimationFrame(next));
        requestAnimationFrame(next);
      });
      const { runKernel } = await import('/assets/js/app/worker-pool/kernel-run.js');
      const { makeStream } = await import('/assets/js/numerics/rng.js');
      const { heldMachine, holdMachine } = await import('/assets/js/utils/machine.js');
      holdMachine({ ...heldMachine(), gangWorkers: null });
      // The first example that runs on several workers: a gang whose workers are started again over several frames.
      for (const program of await (await import('/assets/js/numerics/programs/index.js')).loadPrograms()) {
        for (const example of program.examples) {
          const { made } = await runKernel(program, { params: example.params, inputs: example.inputs(makeStream(1)) });
          if (made.workers < 2) continue;
          const atLeave = started;
          dispatchEvent(new Event('beforeunload'));
          await frames(made.workers + 3);
          const whileLeaving = started - atLeave;
          // The page stays: a key pressed on it.
          dispatchEvent(new KeyboardEvent('keydown', { key: 'Shift' }));
          await frames(2 * made.workers + 3);
          return { members: made.workers, whileLeaving, startedOnStay: started - atLeave, beforeLeave: atLeave };
        }
      }
      return null;
    });
    expect(seen).not.toBeNull();
    expect(seen.whileLeaving, JSON.stringify(seen)).toBe(0);
    // Every worker of the gang that had not started when the page was asked to leave starts once it stays.
    expect(seen.startedOnStay, JSON.stringify(seen)).toBeGreaterThan(0);
    expect(pageErrors).toEqual([]);
  });

  // A worker that cannot load on a page that stays (a host that no longer has its script) is the pool's failure,
  // said as it is, with nothing left unhandled, and the app goes on: the next computation starts a new pool.
  test('says why its worker could not load, leaves nothing unhandled, and the next run starts again', async ({ page }) => {
    const pageErrors = [];
    page.on('pageerror', error => pageErrors.push(error.message));
    await page.goto(DATASET_URL, { waitUntil: 'domcontentloaded' });
    await expect(page.locator('#dataset-name')).toHaveText('Current UI fixture');
    // The pool's workers end once idle, and the next run starts them again: from now on, from a script the host lost.
    await page.route(/\/pool-worker\.js/, route => route.fulfill({ status: 404, contentType: 'text/plain', body: 'Not found' }));
    const run = () => page.evaluate(async () => {
      const { getWorkerPool } = await import('/assets/js/app/worker-pool/worker-pool.js');
      const { runKernel } = await import('/assets/js/app/worker-pool/kernel-run.js');
      const { makeStream } = await import('/assets/js/numerics/rng.js');
      getWorkerPool().terminate();
      const program = (await (await import('/assets/js/numerics/programs/index.js')).loadPrograms()).find(each => each.id === 'matrix-totals');
      const [example] = program.examples;
      try {
        const { made } = await runKernel(program, { params: example.params, inputs: example.inputs(makeStream(1)) });
        return { workers: made.workers };
      } catch (error) {
        return { failed: String(error?.message ?? error), code: error?.code ?? null };
      }
    });
    const failed = await run();
    expect(failed).toEqual({
      code: 'worker-failed',
      failed: expect.stringContaining('could not be loaded: the server answered 404 for /assets/js/app/worker-pool/pool-worker.js'),
    });
    // A task's turn after the failure, then another: anything left unhandled would be said by now.
    await page.evaluate(() => new Promise(resolve => setTimeout(() => setTimeout(resolve, 0), 0)));
    expect(pageErrors).toEqual([]);
    await page.unroute(/\/pool-worker\.js/);
    expect((await run()).workers).toBeGreaterThan(0);
    expect(pageErrors).toEqual([]);
  });
});

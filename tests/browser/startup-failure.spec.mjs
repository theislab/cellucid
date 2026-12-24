import { readFile } from 'node:fs/promises';
import { createServer } from 'node:net';

import { expect, test } from './helpers/test.mjs';
import { appUrl, ENCODED_SAMPLE_CATALOG_URL } from './helpers/origins.mjs';
import { tabKey } from './helpers/dialog-keys.mjs';


for (const { what, search, said } of [
  { what: 'a Cellucid server with no address', search: 'remote=', said: 'This link\'s "remote" has no value.' },
  { what: 'two datasets', search: 'dataset=a&dataset=b', said: 'This link names "dataset" 2 times; a link names it once.' },
  { what: 'a dataset with a space before its name', search: 'dataset=%20a', said: 'This link\'s "dataset" has spaces around its value (" a"); remove them.' },
  { what: 'a value other than true', search: 'anndata=1', said: 'This link\'s "anndata" is "1"; it can only be "true".' },
  { what: 'a source there is not', search: 'source=foo', said: 'This link\'s "source" is "foo"; a link\'s source is "local-demo" (a sample dataset) or "remote" (a Cellucid server).' },
  { what: 'a Cellucid server and data', search: 'remote=http%3A%2F%2F127.0.0.1%3A1&data=x', said: 'This link names both a Cellucid server ("remote") and data ("data"); a link opens one of them.' },
  { what: 'a viewer that Python or R opened', search: 'viewer=1', said: /^This link is the address of a viewer that Python or R opened/ },
]) {
  test(`a link Cellucid cannot read leaves it running and says what is wrong with the link: ${what}`, async ({ page }) => {
    // It must not stop Cellucid on "Cellucid could not start —
    // Something went wrong while starting", Try again first.
    const pageErrors = [];
    page.on('pageerror', error => pageErrors.push(error.stack || error.message));
    await page.goto(`/?sampleCatalog=${ENCODED_SAMPLE_CATALOG_URL}&${search}`, { waitUntil: 'domcontentloaded' });
    const failed = page.locator('.opening-overlay[data-state="failed"]');
    await expect(failed).toBeVisible();
    await expect(page.locator('#cellucid-startup-failure')).toHaveCount(0);
    await expect(page.locator('html')).toHaveAttribute('data-startup-phase', 'ready');
    await expect(failed.locator('.opening-step')).toHaveText(said);
    // Opening the same link again meets the same refusal: the way on leads.
    await expect(failed.locator('.opening-actions button')).toHaveText(['Open without this link', 'Try again']);
    await expect(page.locator('#welcome-modal[open]')).toHaveCount(0);
    await expect(page.locator('#dataset-name')).toHaveText('No dataset open');
    // Open without this link drops every parameter the link named its data
    // with, and keeps the page's own (the sample catalog).
    await failed.getByRole('button', { name: 'Open without this link' }).click();
    expect([...new URL(page.url()).searchParams.keys()]).toEqual(['sampleCatalog']);
    expect(pageErrors).toEqual([]);
  });
}

test('the startup failure screen holds the keyboard and folds the technical message under Details', async ({
  page
}, testInfo) => {
  // A browser older than Cellucid needs: the one screen the app cannot run past.
  await page.addInitScript(() => {
    AbortSignal.any = undefined;
  });
  await page.goto(`/?sampleCatalog=${ENCODED_SAMPLE_CATALOG_URL}`, { waitUntil: 'domcontentloaded' });
  const failure = page.locator('#cellucid-startup-failure');
  await expect(failure).toBeVisible();
  await expect(failure).toHaveAttribute('role', 'alert');
  await expect(failure).toHaveAttribute('data-failure', 'browser');
  await expect(failure).toHaveCount(1);
  await expect(failure.locator('.welcome-title')).toHaveText('This browser cannot run Cellucid');
  await expect(failure.locator('.welcome-intro')).not.toContainText('AbortSignal');
  // The application behind it is out of reach: Tab stays on the screen.
  // WebKit, like Safari, moves to links and buttons with Option+Tab (plain
  // Tab reaches them only with "Press Tab to highlight each item" on).
  await page.keyboard.press(tabKey(testInfo.project.name));
  await expect(failure.getByRole('link', { name: 'Try again' })).toBeFocused();
  const details = failure.locator('details.welcome-details');
  await expect(details).not.toHaveAttribute('open', /.*/);
  await expect(details.locator('.welcome-details-text')).toBeHidden();
  await details.locator('summary').click();
  await expect(details.locator('.welcome-details-text')).toContainText('This browser lacks AbortSignal.any');
  await page.screenshot({
    path: testInfo.outputPath(
      `startup-failure-${testInfo.project.name}.png`
    ),
    fullPage: true
  });

  // In a notebook's cell the screen leaves the keyboard with the page around it: what a person
  // types in the next cell stays there.
  const app = page.url();
  await page.route('**/notebook.html', route => route.fulfill({
    contentType: 'text/html',
    body: `<label>Next cell <input></label><iframe src="${app.replaceAll('&', '&amp;')}" width="900" height="600"></iframe>`,
  }));
  await page.goto('/notebook.html', { waitUntil: 'commit' });
  const cell = page.getByLabel('Next cell');
  await cell.focus();
  await expect(page.frameLocator('iframe').locator('#cellucid-startup-failure')).toBeVisible();
  await page.keyboard.type('adata.obs');
  await expect(cell).toHaveValue('adata.obs');
});

test('a data link that does not open leaves Cellucid running and offers the ways on', async ({
  page
}) => {
  const missing = appUrl('/tests/browser/fixtures/missing-startup-link.h5ad');
  await page.goto(`/?sampleCatalog=${ENCODED_SAMPLE_CATALOG_URL}&data=${encodeURIComponent(missing)}&dataset=x`, { waitUntil: 'domcontentloaded' });
  // Not the startup failure screen: the app starts, and the failed opening
  // says why over the empty viewer.
  const failed = page.locator('.opening-overlay[data-state="failed"]');
  await expect(failed).toBeVisible();
  await expect(page.locator('html')).toHaveAttribute('data-startup-phase', 'ready');
  await expect(page.locator('#cellucid-startup-failure')).toHaveCount(0);
  await expect(failed.locator('.opening-title')).toHaveText('The data could not be opened');
  // The reason itself, not a generic "could not read", and said once: no
  // card beside the dialog repeats it.
  // The host's own answer, said as the host's (`formats/io/byte-source.js`).
  const reason = /^missing-startup-link\.h5ad was not found at .* \(HTTP 404, not found\): the link or record does not exist, or it moved\. Check the link, or ask its owner\.$/;
  await expect(failed.locator('.opening-step')).toHaveText(reason);
  await expect(failed.locator('.welcome-details-text')).toBeHidden();
  await expect(failed.locator('.welcome-details-text')).toContainText('missing-startup-link.h5ad');
  await expect(page.locator('.notification', { hasText: 'missing-startup-link.h5ad' })).toHaveCount(0);
  // A missing file stays missing however often it is asked for: the way on
  // the failure leads with is opening Cellucid without the link.
  await expect(failed.locator('.opening-actions button')).toHaveText(['Open without this link', 'Try again']);
  await expect(failed.getByRole('button', { name: 'Open without this link' })).toBeFocused();

  // Open without this link: the failure goes, the address loses the link's
  // parameters and nothing else, and the app is there to use.
  await failed.getByRole('button', { name: 'Open without this link' }).click();
  await expect(page.locator('.opening-overlay[data-state="failed"]')).toHaveCount(0);
  expect([...new URL(page.url()).searchParams.keys()]).toEqual(['sampleCatalog']);
  await expect(page.locator('#dataset-name')).toHaveText('No dataset open');
  await expect(page.locator('#user-data-open-btn')).toBeEnabled();
  // The empty viewer offers the ways to open data, a sample in one click.
  const empty = page.locator('.opening-overlay[data-state="empty"]');
  await expect(empty).toBeVisible();
  await expect(empty.locator('.start-open-file')).toBeEnabled();
  // One chosen there takes the panel away.
  await empty.locator('button.start-sample-row').first().click();
  await expect(page.locator('#dataset-name')).not.toHaveText('No dataset open');
  await expect(page.locator('.opening-overlay')).toBeHidden();
});

test('a browser whose graphics process hands back a lost context is told to reload, not shown a shader failure', async ({
  page
}) => {
  // WebKit after a GPU reset gives every new context lost (WebKit bug
  // 328185): the viewer's context is lost as it is made.
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.addInitScript(() => {
    const getContext = HTMLCanvasElement.prototype.getContext;
    HTMLCanvasElement.prototype.getContext = function (kind, ...rest) {
      const context = getContext.call(this, kind, ...rest);
      if (kind === 'webgl2' && context !== null && !context.isContextLost()) {
        context.getExtension('WEBGL_lose_context').loseContext();
      }
      return context;
    };
  });
  await page.goto(`/?sampleCatalog=${ENCODED_SAMPLE_CATALOG_URL}`, { waitUntil: 'domcontentloaded' });
  const failure = page.locator('#cellucid-startup-failure');
  await expect(failure).toBeVisible();
  await expect(failure).toHaveAttribute('data-failure', 'graphics');
  await expect(failure.locator('.welcome-title')).toHaveText('The browser\u2019s graphics stopped working');
  await expect(failure).toContainText('Reload the page; if this happens again, restart the browser.');
  await expect(failure).not.toContainText(/shader/i);
  await expect(failure.getByRole('link', { name: 'Open Cellucid without this link' })).toHaveCount(0);
  expect(errors.filter(message => /shader/i.test(message))).toEqual([]);
});

/**
 * Holds every startup step deadline (60 s, `STARTUP_STEP_DEADLINE_MS`) until
 * the test expires it. The deadline runs on an ordinary timer, so only a timer
 * of exactly that length is held; every other timer keeps its real length.
 *
 * A deadline shortened to 400 ms would make every step race it, and startup
 * would stall on a runner where reading the dataset takes longer, before ever
 * reaching the request the test holds. Held, a step's deadline only fires when
 * `expireStartupDeadlines` is called, which the tests do once the request they
 * hold is in flight; the steps before it have released theirs by then. The
 * opening's own stall measure has the same length but stands down while a
 * step's deadline runs (`onStartupStepDeadline` in `utils/startup-step-deadline.js`), so
 * exactly one held timer, the waiting step's deadline, is what the tests
 * expire.
 */
async function holdStartupDeadlines(page) {
  await page.addInitScript(() => {
    const realSetTimeout = window.setTimeout.bind(window);
    const realClearTimeout = window.clearTimeout.bind(window);
    const held = new Map();
    let nextId = -1;
    window.setTimeout = (handler, milliseconds, ...args) => {
      if (milliseconds !== 60_000) return realSetTimeout(handler, milliseconds, ...args);
      // Negative ids never collide with the browser's own timer ids.
      const id = nextId--;
      held.set(id, () => handler(...args));
      return id;
    };
    window.clearTimeout = id => {
      if (!held.delete(id)) realClearTimeout(id);
    };
    window.__expireStartupDeadlines = () => {
      const due = [...held.values()];
      held.clear();
      for (const fire of due) fire();
      return due.length;
    };
  });
}

/**
 * Holds every request matching `pattern` open forever: it neither answers nor
 * fails. The returned `inFlight` settles once the first one has been made.
 */
async function stallRequests(page, pattern) {
  let stalled = () => {};
  const inFlight = new Promise(resolve => {
    stalled = resolve;
  });
  await page.route(pattern, () => stalled());
  return { inFlight };
}

/** Expire the deadline of the step waiting on the stalled request. */
async function expireStartupDeadlines(page) {
  expect(await page.evaluate(() => window.__expireStartupDeadlines())).toBe(1);
}

/**
 * A sample catalog that names `session` as its default dataset's starting
 * view (bytes and digest are never checked: the request is held).
 */
async function catalogWithStartingView(page) {
  const catalog = JSON.parse(await readFile(new URL('./fixtures/catalog/datasets.json', import.meta.url), 'utf8'));
  catalog.datasets[0].session = { path: 'current-ui.cellucid-session', bytes: 10, sha256: '0'.repeat(64) };
  await page.route('**/tests/browser/fixtures/catalog/datasets.json', route => route.fulfill({
    body: JSON.stringify(catalog), contentType: 'application/json', status: 200,
  }));
}

// Every network wait of the start is a step with a deadline: held open, each ends at its deadline saying what it
// waited for and where. A wait for the page's own server, the catalog or a sample's starting view stops the start
// (the startup failure screen); one for what a link opens fails that opening over the empty viewer, and Cellucid
// runs.
const SAMPLES = `sampleCatalog=${ENCODED_SAMPLE_CATALOG_URL}`;
const LINKED_FILE = appUrl('/tests/browser/fixtures/current-ui-smoke.h5ad');
/**
 * A server on this machine that takes every connection and never answers:
 * `inFlight` settles once the first connection has arrived.
 */
/**
 * Note on the page the startup phase it had entered when the application's
 * teardown (`window._cellucidDispose`) was published: `null` before any.
 */
async function notePhaseOfDisposal(page) {
  await page.addInitScript(() => {
    let dispose;
    Object.defineProperty(window, '_cellucidDispose', {
      configurable: true,
      get: () => dispose,
      set(value) {
        window.__phaseOfDisposal = document.documentElement.dataset.startupPhase ?? null;
        dispose = value;
      },
    });
  });
}

async function silentServer() {
  const sockets = new Set();
  let arrived = () => {};
  const inFlight = new Promise(resolve => { arrived = resolve; });
  const server = createServer(socket => {
    sockets.add(socket);
    arrived();
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  return {
    origin: `http://127.0.0.1:${server.address().port}`,
    inFlight,
    close: () => {
      for (const socket of sockets) socket.destroy();
      server.close();
    },
  };
}

for (const { name, search = '', held = null, address: named = null, phase, doing, stops, prepare = null, silentServer: silent = false } of [
  { name: 'the page\'s own server', search: '', held: '**/_cellucid/health', address: '/_cellucid/health', phase: 'health', doing: 'checking the data server', stops: true },
  { name: 'the sample catalog', search: SAMPLES, held: '**/tests/browser/fixtures/catalog/datasets.json', address: '/tests/browser/fixtures/catalog/datasets.json', phase: 'catalog', doing: 'reading the dataset catalog', stops: true },
  {
    name: 'a sample\'s starting view', search: `${SAMPLES}&dataset=current-ui`, held: '**/tests/browser/fixtures/catalog/current-ui.cellucid-session',
    address: '/tests/browser/fixtures/catalog/current-ui.cellucid-session', phase: 'session', doing: 'reading the published default session', stops: true,
    prepare: catalogWithStartingView,
  },
  // A server that takes the connection and never answers (the reader's worker asks it, and Firefox routes no
  // request a worker makes, so the silence is the server's own in every engine).
  { name: 'a Cellucid server a link names', silentServer: true, phase: 'health', doing: 'checking the data server', stops: false },
  { name: 'the data a link names', search: `${SAMPLES}&data=${encodeURIComponent(LINKED_FILE)}`, held: '**/tests/browser/fixtures/current-ui-smoke.h5ad', address: LINKED_FILE, phase: 'catalog', doing: 'opening the data link', stops: false },
]) {
  test(`a startup request that never answers names its phase and URL: ${name}`, async ({ page }) => {
    await holdStartupDeadlines(page);
    await notePhaseOfDisposal(page);
    if (prepare !== null) await prepare(page);
    // Held open forever: it neither answers nor fails, the stall that would leave the page waiting with no word.
    const server = silent ? await silentServer() : null;
    try {
      const stalled = server ?? await stallRequests(page, held);
      const address = server?.origin ?? named;
      const opened = server === null ? search : `remote=${encodeURIComponent(server.origin)}`;
      await page.goto(`/?${opened}`, { waitUntil: 'domcontentloaded' });
      await stalled.inFlight;
      await expect(page.locator('html')).toHaveAttribute('data-startup-phase', phase);
      // The application's teardown was published before startup's first step, so a page closed while startup
      // waits can be retired.
      expect(await page.evaluate(() => [window.__phaseOfDisposal, typeof window._cellucidDispose])).toEqual([null, 'function']);
      await expireStartupDeadlines(page);
      if (stops) {
        const failure = page.locator('#cellucid-startup-failure');
        await expect(failure).toBeVisible();
        await expect(failure).toHaveAttribute('role', 'alert');
        await expect(failure).toContainText(`Startup stalled while ${doing}`);
        await expect(failure).toContainText(address);
        await expect(page.locator('html')).toHaveAttribute('data-startup-phase', phase);
        // A startup that ends here retires the application it built.
        await expect.poll(() => page.evaluate(() => window._cellucidViewer.isDisposalSettled())).toBe(true);
      } else {
        const failed = page.locator('.opening-overlay[data-state="failed"]');
        await expect(failed).toBeVisible();
        await expect(failed.locator('.welcome-details-text')).toContainText(`Startup stalled while ${doing}`);
        await expect(failed.locator('.welcome-details-text')).toContainText(address);
        await expect(page.locator('#cellucid-startup-failure')).toHaveCount(0);
        await expect(page.locator('html')).toHaveAttribute('data-startup-phase', 'ready');
      }
    } finally {
      server?.close();
    }
  });
}

test('a failed opening stays in view above the sidebar, which open on a phone fills the screen', async ({
  page
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const missing = appUrl('/tests/browser/fixtures/missing-startup-link.h5ad');
  await page.goto(`/?sampleCatalog=${ENCODED_SAMPLE_CATALOG_URL}&data=${encodeURIComponent(missing)}&dataset=x`, { waitUntil: 'domcontentloaded' });
  const failed = page.locator('.opening-overlay[data-state="failed"]');
  await expect(failed).toBeVisible();
  const panel = failed.locator('.opening-panel');
  const sidebar = page.locator('#sidebar');
  // The phone panel starts as its peek bar; opened full screen, it lies
  // under the failed opening, which stays on top.
  await page.locator('#phone-sheet-bar').dispatchEvent('click');
  await expect(sidebar).not.toHaveClass(/\bhidden\b/);
  await expect(sidebar).toBeVisible();
  // Measured once it has slid in: the sheet is the whole screen.
  await expect.poll(async () => {
    const box = await sidebar.boundingBox();
    return box === null ? null : { x: Math.round(box.x), width: Math.round(box.width) };
  }).toEqual({ x: 0, width: 390 });
  const [panelBox, sidebarBox] = [await panel.boundingBox(), await sidebar.boundingBox()];
  // The two overlap: the sidebar covers the middle of the screen.
  expect(sidebarBox.x < panelBox.x + panelBox.width && panelBox.x < sidebarBox.x + sidebarBox.width).toBe(true);
  expect(sidebarBox.y < panelBox.y + panelBox.height && panelBox.y < sidebarBox.y + sidebarBox.height).toBe(true);
  // The panel is what is under the pointer there, and its ways on take a click.
  const onTop = await panel.evaluate(element => {
    const box = element.getBoundingClientRect();
    const hit = document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2);
    return element.contains(hit);
  });
  expect(onTop).toBe(true);
  await failed.getByRole('button', { name: 'Try again' }).click({ trial: true });
  await failed.getByRole('button', { name: 'Open without this link' }).click({ trial: true });
});

test('a dataset that stops arriving before its first view is a data failure, not a startup failure', async ({
  page
}) => {
  await holdStartupDeadlines(page);
  // Every read of the dataset's file is held open: nothing arrives. They are
  // let through at the end, so the dataset list finishes and the app can be
  // retired.
  const held = [];
  let inFlight = () => {};
  const stalled = { inFlight: new Promise(resolve => { inFlight = resolve; }) };
  await page.route('**/tests/browser/fixtures/catalog/current-ui.h5ad', route => {
    held.push(route);
    inFlight();
  });
  await page.goto(
    `/?sampleCatalog=${ENCODED_SAMPLE_CATALOG_URL}&dataset=current-ui`,
    { waitUntil: 'domcontentloaded' }
  );
  await stalled.inFlight;
  await expect(page.locator('html')).toHaveAttribute('data-startup-phase', 'dataset');
  // The plot runs while the start's dataset is read: the start is ready only once that read settles.
  await expect.poll(() => page.evaluate(() => window._cellucidViewer.getFrameScheduleState().lastCause)).not.toBeNull();
  expect(await page.evaluate(() => window.__expireStartupDeadlines())).toBeGreaterThanOrEqual(1);
  // Cellucid runs without it: the opening fails over the empty viewer, with
  // the ways on, and the startup failure screen is not shown.
  const failed = page.locator('.opening-overlay[data-state="failed"]');
  await expect(failed).toBeVisible();
  await expect(failed.locator('.opening-title')).toHaveText('The data could not be opened');
  await expect(failed.locator('.welcome-details-text')).toContainText('Startup stalled while opening the dataset');
  await expect(failed.getByRole('button', { name: 'Try again' })).toBeVisible();
  await expect(failed.getByRole('button', { name: 'Open without this link' })).toBeVisible();
  await expect(page.locator('#cellucid-startup-failure')).toHaveCount(0);
  await expect(page.locator('html')).toHaveAttribute('data-startup-phase', 'ready');
  expect(await page.evaluate(() => window._cellucidViewer.isDisposed())).toBe(false);
  await Promise.all(held.map(route => route.fallback().catch(() => {})));
});

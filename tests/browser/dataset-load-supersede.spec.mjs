/**
 * A dataset choice made while another dataset is still loading replaces it.
 *
 * Every dataset change — the startup selection, a sample, None, a file, a
 * folder, a connection that opens its only dataset, the benchmark — begins one
 * transaction when the user acts, and beginning one aborts the load in flight.
 * A choice made during a load is never discarded behind it (the startup
 * load runs before any control is wired), and never loses to it (a file still
 * being read must not publish over a sample chosen after it).
 *
 * Each case holds the load in flight -- an opening at the AnnData reader
 * worker (`holdOpening`), a file read at its reader's transport -- makes the
 * second choice, and then lets what it held go. The end state must be exactly the
 * last choice — the dataset select, the dataset panel, the viewer and the
 * startup phase agree — and the superseded load must never publish, never
 * leave a progress notification or a pending select entry behind, and never
 * log a product error.
 */
import path from 'node:path';
import {
  closePageWithApplicationRetirement,
  expect,
  test,
} from './helpers/test.mjs';
import { serveAnnDataServer } from './helpers/anndata-server.mjs';
import { APP_ORIGIN, SAMPLE_ORIGIN, SAMPLE_PORT, appUrl } from './helpers/origins.mjs';
import { workerScriptPattern } from './helpers/worker-scripts.mjs';
import { openCollapsedPanels } from './helpers/panels.mjs';
import {
  DEVELOPMENT,
  H5AD,
  H5AD_PATH,
  NONE,
  PENDING_OPTION,
  UNLISTED_OPTION,
  SAMPLE_CATALOG,
  START,
  TRAJECTORY,
  chooseSessionFile,
  demoCatalogDirectory,
  expectAnnouncedOnce,
  expectNeverPublished,
  expectNoFailureAnnounced,
  expectSettledOn,
  holdOpening,
  holdRequests,
  jsonResponse,
  observePage,
  openStarted,
  openWithHeldStart,
  readRecord,
  releaseAndDrain,
  savedSessionFor,
  serveDemoFile,
  serveOneDatasetRemote,
  startUrl,
} from './helpers/dataset-loading.mjs';
import { chooseFiles } from './helpers/file-input.mjs';
import { dismissWelcome, publishSite, visitSite } from './helpers/welcome.mjs';
import { TEST_COMMIT, answerLastCommit } from './helpers/github-api.mjs';

/* ------------------------------------------------------------------ *
 * The startup dataset is still loading
 * ------------------------------------------------------------------ */

test('a file chosen while the startup dataset loads replaces it', async ({
  page,
}) => {
  const { held, productErrors } = await openWithHeldStart(page);
  await chooseFiles(page.locator('#user-data-file-input'), H5AD_PATH);
  await expectSettledOn(page, H5AD);
  await releaseAndDrain(page, held);
  await expectSettledOn(page, H5AD);
  await expectNeverPublished(page, START.name);
  await expectNoFailureAnnounced(page);
  expect(productErrors).toEqual([]);
});

test('a file opens while the samples\' host has not answered; once it has, they are listed as their catalog names them', async ({
  page,
}) => {
  const productErrors = await observePage(page);
  await publishSite(page);
  const held = await holdRequests(page, /\/fixtures\/catalog\/datasets\.json/);
  await visitSite(page);
  await dismissWelcome(page);
  await expect.poll(() => held.started).toBeGreaterThan(0);
  await chooseFiles(page.locator('#user-data-file-input'), H5AD_PATH);
  await expect(page.locator('#dataset-name')).toHaveText(H5AD.name);
  const sample = page.locator(`#dataset-select option[value="${TRAJECTORY.select}"]`);
  await expect(sample).toHaveCount(0);
  await releaseAndDrain(page, held);
  await expect(sample).toContainText(TRAJECTORY.name);
  await expectSettledOn(page, H5AD);
  await expectNoFailureAnnounced(page);
  expect(productErrors).toEqual([]);
});

test('a sample chosen while the startup dataset loads replaces it', async ({
  page,
}) => {
  const { held, productErrors } = await openWithHeldStart(page);
  await page.locator('#dataset-select').selectOption(TRAJECTORY.select);
  await expectSettledOn(page, TRAJECTORY);
  await releaseAndDrain(page, held);
  await expectSettledOn(page, TRAJECTORY);
  await expectNeverPublished(page, START.name);
  await expectNoFailureAnnounced(page);
  expect(productErrors).toEqual([]);
});

test('None chosen while the startup dataset loads clears it', async ({
  page,
}) => {
  const { held, productErrors } = await openWithHeldStart(page);
  await page.locator('#dataset-select').selectOption(NONE.select);
  await expectSettledOn(page, NONE);
  await releaseAndDrain(page, held);
  await expectSettledOn(page, NONE);
  await expectNeverPublished(page, START.name);
  await expectNoFailureAnnounced(page);
  expect(productErrors).toEqual([]);
});

test('a session chosen while the startup dataset loads is applied once it has loaded', async ({
  page,
  context,
}, testInfo) => {
  await openStarted(page);
  const sessionPath = await savedSessionFor(
    page,
    testInfo,
    START,
    'startup-session',
  );
  const second = await context.newPage();
  try {
    const { held, productErrors } = await openWithHeldStart(second);
    await chooseSessionFile(second, sessionPath);
    // The session waits, visibly, for the dataset it will be applied to.
    await expect(
      second.locator('#notification-center .notification').filter({
        hasText: /Load the session.*Queued/,
      }),
    ).toHaveCount(1);
    await releaseAndDrain(second, held);
    await expectSettledOn(second, START);
    await openCollapsedPanels(second);
    await expect(second.locator('#background-select')).toHaveValue('black');
    await expectAnnouncedOnce(second, /Session fully restored/);
    await expectNoFailureAnnounced(second);
    expect(productErrors).toEqual([]);
  } finally {
    await closePageWithApplicationRetirement(second);
  }
});

test('a benchmark run while the startup dataset loads replaces it', async ({
  page,
}) => {
  const { held, productErrors } = await openWithHeldStart(page);
  await page.locator('#benchmark-section > summary').click();
  await expect(page.locator('#benchmark-run')).toBeEnabled();
  await page.locator('#benchmark-count').fill('1000');
  await page.locator('#benchmark-pattern').selectOption('atlas');
  await page.locator('#benchmark-run').click();
  await expect
    .poll(() => page.evaluate(() => window._cellucidState.pointCount))
    .toBe(1000);
  // Synthetic points replace the runtime; they are no choice of the menu.
  await expect(page.locator('#dataset-select')).toHaveValue(UNLISTED_OPTION);
  await expect(page.locator('html')).toHaveAttribute(
    'data-startup-phase',
    'ready',
  );
  await releaseAndDrain(page, held);
  await expect
    .poll(() => page.evaluate(() => window._cellucidViewer.getPointCount()))
    .toBe(1000);
  await expectNeverPublished(page, START.name);
  await expect(page.locator('#dataset-info')).not.toHaveAttribute('data-state', 'loading');
  await expectNoFailureAnnounced(page);
  expect(productErrors).toEqual([]);
});

test('a one-dataset server connected while the startup dataset loads replaces it', async ({
  page,
}) => {
  await serveOneDatasetRemote(page, TRAJECTORY);
  const { held, productErrors } = await openWithHeldStart(page);
  await page.locator('#data-address').fill(SAMPLE_ORIGIN);
  await page.locator('#data-address-open-btn').click();
  const remote = { ...TRAJECTORY, select: UNLISTED_OPTION };
  await expectSettledOn(page, remote);
  await releaseAndDrain(page, held);
  await expectSettledOn(page, remote);
  await expectNeverPublished(page, START.name);
  await expectNoFailureAnnounced(page);
  expect(productErrors).toEqual([]);
});

/** A GitHub repository whose catalog holds `target` alone, at `ONE_REPOSITORY`. */
const ONE_REPOSITORY = 'cellucid-tests/one/catalog';
async function serveOneDatasetRepository(page, target) {
  const rawPrefix =
    'https://raw.githubusercontent.com/cellucid-tests/one/HEAD/catalog/';
  await page.route(`${rawPrefix}datasets.json`, route =>
    jsonResponse(route, {
      schema: 2,
      default: target.id,
      datasets: [{ id: target.id, path: `${target.id}.zarr.zip` }],
    }));
  // Listed at the catalog's ref; opened at the commit that last wrote it, as
  // GitHub's API names it.
  await serveDemoFile(page, `${rawPrefix}${target.id}.zarr.zip`, target);
  await answerLastCommit(page, { owner: 'cellucid-tests', repo: 'one' });
  await serveDemoFile(
    page,
    `https://raw.githubusercontent.com/cellucid-tests/one/${TEST_COMMIT}/catalog/${target.id}.zarr.zip`,
    target,
  );
}

test('a one-dataset GitHub repository connected while the startup dataset loads replaces it', async ({
  page,
}) => {
  await serveOneDatasetRepository(page, TRAJECTORY);
  const { held, productErrors } = await openWithHeldStart(page);
  await page.locator('#data-address').fill(ONE_REPOSITORY);
  await page.locator('#data-address-open-btn').click();
  const github = { ...TRAJECTORY, select: UNLISTED_OPTION };
  await expectSettledOn(page, github);
  await releaseAndDrain(page, held);
  await expectSettledOn(page, github);
  await expectNeverPublished(page, START.name);
  await expectNoFailureAnnounced(page);
  expect(productErrors).toEqual([]);
});

/* ------------------------------------------------------------------ *
 * Another dataset change is still loading
 * ------------------------------------------------------------------ */

test('a file chosen while a sample loads replaces it', async ({ page }) => {
  const productErrors = await openStarted(page);
  const held = await holdOpening(page, DEVELOPMENT);
  const since = (await readRecord(page)).names.length;
  await page.locator('#dataset-select').selectOption(DEVELOPMENT.select);
  await expect.poll(() => held.started).toBeGreaterThan(0);
  await chooseFiles(page.locator('#user-data-file-input'), H5AD_PATH);
  await expectSettledOn(page, H5AD);
  await releaseAndDrain(page, held);
  await expectSettledOn(page, H5AD);
  await expectNeverPublished(page, DEVELOPMENT.name, since);
  await expectNoFailureAnnounced(page);
  expect(productErrors).toEqual([]);
});

// The H5AD read is held by holding the HDF5 reader (`formats/hdf5`), which
// the AnnData reader worker imports when it starts. Every file opened gets
// its own worker, so only the first import after the hold (the chosen file's)
// is held. Firefox does not route the requests a dedicated worker makes, so
// there it cannot be held; Chromium and WebKit run these two cases.
const HDF5_READER = /\/assets\/js\/formats\/hdf5\/index\.js$/;
// The worker that fetches it: a read the newer choice replaced ends it, and
// the held request with it.
const READER_WORKER = workerScriptPattern('annDataReaderWorker');
const FIREFOX_WORKER_ROUTING =
  'Firefox does not route requests made by the AnnData reader worker';

test('a sample chosen while a file is still being read replaces it', async ({
  browserName,
  page,
}) => {
  test.skip(browserName === 'firefox', FIREFOX_WORKER_ROUTING);
  const productErrors = await openStarted(page);
  // The HDF5 reader is fetched when the reader worker starts, so holding it
  // holds the read itself.
  const held = await holdRequests(page, HDF5_READER, { first: 1, worker: READER_WORKER });
  await chooseFiles(page.locator('#user-data-file-input'), H5AD_PATH);
  await expect.poll(() => held.started).toBeGreaterThan(0);
  // The select shows what is being opened while it is read.
  await expect(page.locator('#dataset-select')).toHaveValue(PENDING_OPTION);
  await page.locator('#dataset-select').selectOption(TRAJECTORY.select);
  await expectSettledOn(page, TRAJECTORY);
  await releaseAndDrain(page, held);
  await expectSettledOn(page, TRAJECTORY);
  await expectNeverPublished(page, H5AD.name);
  const { notifications } = await readRecord(page);
  expect(
    notifications.filter(entry => /Opened .+: \d[\d.,K]* cells/.test(entry.text)),
  ).toEqual([]);
  await expectNoFailureAnnounced(page);
  expect(productErrors).toEqual([]);
});

test('a sample chosen while the benchmark prepares replaces it', async ({
  page,
}) => {
  const productErrors = await openStarted(page);
  const held = await holdRequests(
    page,
    /\/assets\/js\/app\/ui\/modules\/benchmark\/generation\.js/,
  );
  await page.locator('#benchmark-section > summary').click();
  await expect(page.locator('#benchmark-run')).toBeEnabled();
  await page.locator('#benchmark-count').fill('1000');
  await page.locator('#benchmark-pattern').selectOption('atlas');
  await page.locator('#benchmark-run').click();
  await expect.poll(() => held.started).toBeGreaterThan(0);
  await page.locator('#dataset-select').selectOption(TRAJECTORY.select);
  await expectSettledOn(page, TRAJECTORY);
  await releaseAndDrain(page, held);
  await expectSettledOn(page, TRAJECTORY);
  // The overtaken run says so once; it is not a failure.
  await expectAnnouncedOnce(page, /Benchmark superseded/);
  await expectNoFailureAnnounced(page);
  expect(productErrors).toEqual([]);
});

test('a server that answers after a newer choice is not opened, and says nothing', async ({
  page,
}) => {
  let releaseCatalog = () => {};
  const catalogHeld = new Promise(resolve => {
    releaseCatalog = resolve;
  });
  await serveOneDatasetRemote(page, DEVELOPMENT, { holdCatalog: catalogHeld });
  const productErrors = await openStarted(page);
  await page.locator('#data-address').fill(SAMPLE_ORIGIN);
  await page.locator('#data-address-open-btn').click();
  await expect(
    page.locator('#notification-center .notification').filter({
      hasText: SAMPLE_ORIGIN,
    }),
  ).toHaveCount(1);
  // Chosen after Connect was clicked, so it is the last choice. The server
  // answers while that choice loads.
  await page.locator('#dataset-select').selectOption(TRAJECTORY.select);
  releaseCatalog();
  await expectSettledOn(page, TRAJECTORY);
  // The choice ended that opening: no card of it, no line, no choice of its
  // dataset. Its address opened again shows it.
  await expect(
    page.locator('#notification-center .notification').filter({ hasText: SAMPLE_ORIGIN }),
  ).toHaveCount(0);
  await expect(page.locator('#remote-disconnect-container')).toBeHidden();
  await expect(
    page.locator('#dataset-select option[value^="dataset:remote:"]'),
  ).toHaveCount(0);
  await expectNeverPublished(page, DEVELOPMENT.name);
  await expectNoFailureAnnounced(page);
  expect(productErrors).toEqual([]);
});

test('a link typed while a server is still answering replaces it', async ({
  page,
}) => {
  let releaseCatalog = () => {};
  const catalogHeld = new Promise(resolve => {
    releaseCatalog = resolve;
  });
  await serveOneDatasetRemote(page, DEVELOPMENT, { holdCatalog: catalogHeld });
  await serveOneDatasetRepository(page, TRAJECTORY);
  const productErrors = await openStarted(page);
  const address = page.locator('#data-address');
  await address.fill(SAMPLE_ORIGIN);
  await address.press('Enter');
  await expect(
    page.locator('#notification-center .notification').filter({
      hasText: SAMPLE_ORIGIN,
    }),
  ).toHaveCount(1);
  // The person changes their mind before the server answers.
  await address.fill(ONE_REPOSITORY);
  await address.press('Enter');
  const github = { ...TRAJECTORY, select: UNLISTED_OPTION };
  await expectSettledOn(page, github);
  releaseCatalog();
  await expectSettledOn(page, github);
  await expectNeverPublished(page, DEVELOPMENT.name);
  await expectNoFailureAnnounced(page);
  expect(productErrors).toEqual([]);
});

/* ------------------------------------------------------------------ *
 * Jupyter: the notebook's dataset is the startup dataset
 * ------------------------------------------------------------------ */

/**
 * Serve an authenticated viewer channel on the page's own origin that offers
 * one dataset, and record every event the viewer posts to Python.
 */
async function serveViewerHostBridge(page, target) {
  const { events } = await serveAnnDataServer(page, APP_ORIGIN, {
    ...target,
    file: path.join(demoCatalogDirectory, `${target.id}.zarr.zip`),
  }, { viewerHost: true });
  return events;
}

function viewerHostUrl() {
  const url = new URL('/', appUrl('/'));
  url.searchParams.set('viewer', 'true');
  url.searchParams.set('viewerId', 'viewer-1');
  url.searchParams.set('viewerToken', 'token-1');
  return url.toString();
}

test('the notebook dataset reports ready to Python once it is on screen', async ({
  page,
}) => {
  const productErrors = await observePage(page);
  const events = await serveViewerHostBridge(page, TRAJECTORY);
  await page.goto(viewerHostUrl(), { waitUntil: 'domcontentloaded' });
  // A notebook's one dataset is not a choice of the sample list: the list
  // shows "—" and the Dataset box names it.
  await expectSettledOn(page, { ...TRAJECTORY, select: UNLISTED_OPTION });
  await expect
    .poll(() => events.filter(event => event?.type === 'ready'))
    .toEqual([
      expect.objectContaining({
        type: 'ready',
        n_cells: TRAJECTORY.cells,
        dimensions: 1,
      }),
    ]);
  expect(productErrors).toEqual([]);
});

test('a file chosen while the notebook dataset loads replaces it and Python is not told it is ready', async ({
  page,
}) => {
  const productErrors = await observePage(page);
  const events = await serveViewerHostBridge(page, TRAJECTORY);
  const held = await holdOpening(page, TRAJECTORY);
  await page.goto(viewerHostUrl(), { waitUntil: 'domcontentloaded' });
  await expect.poll(() => held.started).toBeGreaterThan(0);
  await chooseFiles(page.locator('#user-data-file-input'), H5AD_PATH);
  await expectSettledOn(page, H5AD);
  await releaseAndDrain(page, held);
  await expectSettledOn(page, H5AD);
  await expectNeverPublished(page, TRAJECTORY.name);
  // The viewer is not showing the dataset Python's indices describe.
  expect(events.filter(event => event?.type === 'ready')).toEqual([]);
  await expectNoFailureAnnounced(page);
  expect(productErrors).toEqual([]);
});

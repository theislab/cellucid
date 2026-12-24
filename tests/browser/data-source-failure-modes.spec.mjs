/**
 * Every data-loading path fails bounded, explains itself, and leaves the
 * application in a state the user can act from.
 *
 * A catalog address with nothing on it, and the catalog under
 * `fixtures/broken-catalogs/` whose listed file is missing, each fail the
 * whole catalog: listing a catalog reads every file it names. (The other
 * causes a catalog can fail for are told apart in the contract tests of the
 * messages.) A dataset that breaks only when
 * it is opened -- removed, cut short or damaged after the catalog was listed
 * -- is reached from a working session, which is the only way to observe
 * recovery; it is made from the demo catalog at the transport.
 *
 * The other synthetic failures are the ones a file cannot express -- an HTTP
 * status and an offline network -- and those are injected at the transport
 * while the loader under test stays real.
 */
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, test } from './helpers/test.mjs';
import { fulfillFile, zipEntryData } from './helpers/anndata-zarr-zip.mjs';
import { demoFile, observePage, readRecord, TRAJECTORY } from './helpers/dataset-loading.mjs';
import { APP_ORIGIN as ORIGIN } from './helpers/origins.mjs';
import { dismissWelcome } from './helpers/welcome.mjs';
import { chooseFiles } from './helpers/file-input.mjs';
import { goOffline } from './helpers/offline.mjs';
import { writeServedFixture } from './helpers/served-fixture.mjs';

const fixturesDirectory = path.join(
  path.dirname(fileURLToPath(import.meta.url)),
  'fixtures',
);
const h5adFixturePath = path.join(fixturesDirectory, 'current-ui-smoke.h5ad');
const zarrFixturePath = path.join(
  fixturesDirectory,
  'current-ui-smoke.zarr.zip',
);

const GOOD_CATALOG = `${ORIGIN}/tests/browser/fixtures/demo-catalog/`;
const BROKEN = `${ORIGIN}/tests/browser/fixtures/broken-catalogs/`;

const GOOD_DATASET = Object.freeze({
  id: 'synthetic-cell-types-2d',
  name: 'Synthetic cell-type islands — 2D',
  cells: 72,
});
/** GOOD_DATASET's file opened by the user: it names itself the same. */
const GOOD_FILE = Object.freeze({
  ...GOOD_DATASET,
  path: path.join(fixturesDirectory, 'demo-catalog', `${GOOD_DATASET.id}.zarr.zip`),
});
const MIXED_DEFAULT = Object.freeze({
  id: 'synthetic-development-3d',
  name: 'Synthetic branching development — 3D',
  cells: 96,
});

/** What `#dataset-name` says while no dataset is open (`dataset-card.js`). */
const NO_DATASET_NAMES = Object.freeze(['No dataset open']);

const CATALOG_NOTICE = '#dataset-notice';
const FIREFOX_WORKER_ROUTING =
  'Firefox does not route requests made by the AnnData reader worker';
const STARTUP_FAILURE = '#cellucid-startup-failure';

function catalogUrl(baseUrl, datasetId) {
  const url = new URL('/', ORIGIN);
  url.searchParams.set('sampleCatalog', baseUrl);
  if (datasetId !== null) url.searchParams.set('dataset', datasetId);
  return url.toString();
}

function optionValue(datasetId) {
  return `dataset:local-demo:${datasetId}`;
}

/** Record what a wet-lab user actually sees, so the report can quote it. */
async function recordUserFacingFailure(page, testInfo, label) {
  const observed = await page.evaluate(() => {
    const text = element =>
      (element === null ? null : element.textContent.trim());
    const notice = document.querySelector('#dataset-notice');
    return {
      catalogNotice: notice === null || notice.hidden
        ? null
        : notice.textContent.trim(),
      startupFailure: text(
        document.getElementById('cellucid-startup-failure'),
      ),
      notifications: [
        ...document.querySelectorAll('#notification-center .notification'),
      ].map(node => node.textContent.trim().replace(/\s+/g, ' ')),
      stats: text(document.getElementById('stats')),
      datasetName: text(document.getElementById('dataset-name')),
    };
  });
  await testInfo.attach(`user-facing-failure-${label}.json`, {
    body: JSON.stringify(observed, null, 2),
    contentType: 'application/json',
  });
  return observed;
}

/**
 * What the app believes it is showing, for a failure that says only "".
 *
 * `#dataset-name` is written in exactly three ways — "No dataset open", what
 * is being opened, and `metadata.name` — so an empty
 * reading means a publication carried an empty name, which is a different defect
 * from a load that never finished; a failure that reports neither
 * cannot tell them apart, so the failure carries the distinction.
 */
async function describeRenderState(page) {
  try {
    return await page.evaluate(() => {
      const text = id => document.getElementById(id)?.textContent ?? null;
      const source = window._cellucidDataSourceManager ?? null;
      return {
        datasetName: text('dataset-name'),
        datasetCells: text('dataset-cells'),
        datasetOrigin: text('dataset-origin'),
        filterCount: text('filter-count'),
        selectValue: document.getElementById('dataset-select')?.value ?? null,
        viewerPointCount: (() => {
          try {
            return window._cellucidViewer?.getPointCount?.() ?? null;
          } catch (error) {
            return `unavailable: ${error?.name ?? error}`;
          }
        })(),
        currentDescriptor: (() => {
          try {
            return source?.getStateSnapshot?.() ?? null;
          } catch (error) {
            return `unavailable: ${error?.name ?? error}`;
          }
        })(),
        errorNotifications: [...document.querySelectorAll('.notification-error')]
          .map(node => node.textContent),
      };
    });
  } catch (error) {
    return { describeFailed: String(error?.message ?? error) };
  }
}

async function expectRenders(page, dataset) {
  try {
    await expect(page.locator('#dataset-name')).toHaveText(dataset.name);
  } catch (error) {
    const state = await describeRenderState(page);
    error.message +=
      `\n\nApp state when the name did not arrive:\n${
        JSON.stringify(state, null, 2)
      }`;
    throw error;
  }
  await expect(page.locator('#dataset-cells')).toHaveText(
    String(dataset.cells),
  );
  await expect(page.locator('#filter-count')).toHaveText(
    `Showing all ${dataset.cells} cells`,
  );
  await expect
    .poll(() => page.evaluate(
      () => window._cellucidViewer.getPointCount(),
    ))
    .toBe(dataset.cells);
}

/** The user opens GOOD_DATASET's file themselves, without reloading. */
async function openGoodFile(page) {
  await chooseFiles(page.locator('#user-data-file-input'), GOOD_FILE.path);
  await expectRenders(page, GOOD_FILE);
}

async function derivedFile(testInfo, name, bytes) {
  const target = testInfo.outputPath(name);
  await mkdir(path.dirname(target), { recursive: true });
  await writeFile(target, bytes);
  return target;
}

/**
 * The error notifications on screen once there is one: waited for as the
 * locator's own state (an error stays until it is dismissed), then read.
 */
async function captureFirstErrorNotification(page) {
  const errors = page.locator('#notification-center .notification-error');
  await expect(errors.first()).toBeAttached();
  return errors.evaluateAll(nodes => nodes.map(node => node.textContent.trim().replace(/\s+/g, ' ')));
}

/* ------------------------------------------------------------------ *
 * Catalog-level failures: absent, wrong format, truncated, denied
 * ------------------------------------------------------------------ */

test('a absent dataset catalog fails bounded and stays recoverable', async ({
  page,
}, testInfo) => {
  await page.goto(catalogUrl(`${ORIGIN}/tests/browser/fixtures/no-such-catalog/`, null), {
    waitUntil: 'domcontentloaded',
  });
  await dismissWelcome(page);

  await expect(page.locator(CATALOG_NOTICE)).toBeVisible();
  // The cause the loader published reaches the notice: an address with
  // nothing on it is not reported as a network problem.
  await expect(page.locator(CATALOG_NOTICE)).toContainText('datasets.json was not found at');
  await expect(
    page.locator(`${CATALOG_NOTICE} button`),
  ).toHaveText('Try again');
  await expect(page.locator(STARTUP_FAILURE)).toHaveCount(0);

  const observed = await recordUserFacingFailure(
    page,
    testInfo,
    'absent',
  );
  // Nothing half-loaded is on screen and nothing unloadable is offered.
  expect(NO_DATASET_NAMES).toContain(observed.datasetName);
  await expect(
    page.locator('#dataset-select option:not([value="__none__"])'),
  ).toHaveText(['No datasets found']);

  // The user can still load their own data without reloading the page.
  await openGoodFile(page);
});

test('a catalog failure recovers in place once the catalog is reachable', async ({
  page,
}, testInfo) => {
  // Serve a 503 until the outage ends, then let the real bytes through, so
  // recovery is tested against a transient outage rather than a permanently
  // broken tree. Startup asks a busy host again on its own before it reports
  // anything; once the notice offers "Try again", nothing asks again behind
  // it, and each "Try again" is one request whose answer is shown at once.
  let outage = true;
  let requests = 0;
  await page.route(`${GOOD_CATALOG}datasets.json`, async route => {
    requests += 1;
    if (outage) {
      await route.fulfill({
        status: 503,
        contentType: 'text/plain',
        body: 'Service Unavailable',
      });
      return;
    }
    await route.continue();
  });

  await page.goto(catalogUrl(GOOD_CATALOG, null), {
    waitUntil: 'domcontentloaded',
  });
  await dismissWelcome(page);
  const retry = page.locator(`${CATALOG_NOTICE} button`);
  await expect(retry).toHaveText('Try again');
  await expect(page.locator(CATALOG_NOTICE)).toContainText(
    /is not answering \(HTTP 503, service unavailable\) for datasets\.json: a problem on [^ ]+'s side/,
  );
  await recordUserFacingFailure(page, testInfo, 'transient-503');
  expect(requests).toBeGreaterThan(1);

  // The notice is the person's to act on: nothing retries behind it.
  const shown = requests;
  await page.waitForTimeout(3_000);
  expect(requests).toBe(shown);

  // "Try again" while the host is still busy: one request, reported at once.
  await retry.click();
  await expect(retry).toHaveText('Try again');
  await expect(page.locator(CATALOG_NOTICE)).toContainText(
    /is not answering \(HTTP 503, service unavailable\) for datasets\.json: a problem on [^ ]+'s side/,
  );
  expect(requests).toBe(shown + 1);

  outage = false;
  await retry.click();
  await expect(page.locator(CATALOG_NOTICE)).toBeHidden();
  expect(requests).toBe(shown + 2);
  await expect(page.locator('#dataset-select')).toBeEnabled();
  await page.locator('#dataset-select').selectOption(
    optionValue(GOOD_DATASET.id),
  );
  await expectRenders(page, GOOD_DATASET);
});

/* ------------------------------------------------------------------ *
 * Dataset failures reached from a working session
 * ------------------------------------------------------------------ */

/**
 * GOOD_DATASET's file, as the demo catalog serves it, broken: removed, cut to a third, or with one byte of its
 * embedding flipped, so its ZIP entry no longer matches its checksum.
 */
const OPENING_FAILURES = Object.freeze({
  removed: route => route.fulfill({ status: 404, body: 'Not Found' }),
  truncated: route => {
    const whole = demoFile(GOOD_DATASET);
    return fulfillFile(route, whole.subarray(0, Math.floor(whole.length / 3)));
  },
  damaged: route => {
    const damaged = Buffer.from(demoFile(GOOD_DATASET));
    const embedding = zipEntryData(damaged, `${GOOD_DATASET.id}.zarr/obsm/X_islands/0.0`);
    damaged[embedding.offset + embedding.length - 1] ^= 0xff;
    return fulfillFile(route, damaged);
  },
});

/**
 * A dataset that cannot be opened is said once: one notification, one short
 * sentence, its own error folded under Details. What to do stays next to
 * the selector with the retry; the opening that failed says nothing more.
 * And the session survives it.
 */
for (const [label, fail] of Object.entries(OPENING_FAILURES)) {
  test(
    `choosing a dataset whose file was ${label} is said once and keeps the session`,
    async ({ browserName, page }, testInfo) => {
      test.skip(browserName === 'firefox', FIREFOX_WORKER_ROUTING);
      await observePage(page);
      await page.goto(catalogUrl(GOOD_CATALOG, MIXED_DEFAULT.id), {
        waitUntil: 'domcontentloaded',
      });
      await dismissWelcome(page);
      await expectRenders(page, MIXED_DEFAULT);
      // The list names it from the catalog: its file is read only to open it.
      await page.route(`${GOOD_CATALOG}${GOOD_DATASET.id}.zarr.zip`, fail);

      await page.locator('#dataset-select').selectOption(
        optionValue(GOOD_DATASET.id),
      );

      await test.step(`a dataset whose file was ${label} is announced by exactly one notification`, async () => {
        await expect(page.locator(CATALOG_NOTICE)).toBeVisible();
        await expectRenders(page, MIXED_DEFAULT);
        await expect(page.locator(
          '#notification-center .notification[data-type="loading"], '
            + '#notification-center .notification[data-type="progress"]',
        )).toHaveCount(0);
        // Settled: every notification ever shown is recorded.
        await page.evaluate(() => new Promise(resolve => {
          setTimeout(() => requestAnimationFrame(() => requestAnimationFrame(resolve)), 0);
        }));
        const { notifications } = await readRecord(page);
        const errors = new Set(
          notifications.filter(entry => entry.type === 'error').map(entry => entry.id),
        );
        expect(errors.size, JSON.stringify(notifications)).toBe(1);
        const card = page.locator('#notification-center .notification-error');
        await expect(card).toHaveCount(1);
        await expect(card.locator('.job-card-title')).toContainText('Opening');
        // Why, and the raw error under Details, are behind the card's (i).
        const why = card.locator('.job-card-facts');
        await expect(why).toBeHidden();
        await expect(why).toContainText(new RegExp(`Could not open "${GOOD_DATASET.name}"\\.|"${GOOD_DATASET.name}" could not be opened: .+`));
        await expect(why).toContainText(/Details: \S/);
      });

      await test.step(`choosing a dataset whose file was ${label} fails bounded and keeps the session`, async () => {
        const errors = await captureFirstErrorNotification(page);
        await testInfo.attach(`user-facing-failure-${label}-file.json`, {
          body: JSON.stringify({ errorNotifications: errors }, null, 2),
          contentType: 'application/json',
        });
        expect(errors.length).toBeGreaterThan(0);
        // The notification says it in one sentence: a host's answer by whose
        // problem it is (`describeHostFault`), any other cause generically;
        // what happened and what to do stay next to the selector too.
        expect(errors.join('\n')).toMatch(new RegExp(`Could not open "${GOOD_DATASET.name}"\\.|"${GOOD_DATASET.name}" could not be opened: `));
        await expect(page.locator(CATALOG_NOTICE)).toContainText(
          `"${GOOD_DATASET.name}" could not be opened`,
        );

        // The session survives: the dataset that was rendered is still rendered,
        // the selector returns to it, and other data still loads.
        await expectRenders(page, MIXED_DEFAULT);
        await expect(page.locator('#dataset-select')).toHaveValue(
          optionValue(MIXED_DEFAULT.id),
        );
        await expect(page.locator(STARTUP_FAILURE)).toHaveCount(0);
        await openGoodFile(page);
      });
    },
  );
}

/**
 * A catalog whose only (default) dataset cannot be described leaves Cellucid
 * running without it: its opening fails over the empty viewer, saying what
 * happened in one sentence, with the dataset file's problem under Details and
 * the ways on.
 */
{
  const label = 'missing-file';
  const names = /forms-h5ad\.h5ad/;
  test('a catalog with a missing file leaves Cellucid running with one actionable opening', async ({
    page,
  }, testInfo) => {
    await page.goto(catalogUrl(`${BROKEN}${label}/`, null), {
      waitUntil: 'domcontentloaded',
    });

    const failed = page.locator('.opening-overlay[data-state="failed"]');
    await expect(failed).toBeVisible();
    await expect(failed.locator('.opening-title')).toHaveText('The data could not be opened');
    await expect(failed.locator('.welcome-details-text')).toContainText(names);
    // The dialog says the reason itself, not a generic sentence.
    await expect(failed.locator('.opening-step')).toContainText(names);
    await expect(failed.getByRole('button', { name: 'Try again' })).toBeVisible();
    await expect(failed.getByRole('button', { name: 'Open without this link' })).toBeVisible();
    // Only a failure of the app itself stops it.
    await expect(page.locator(STARTUP_FAILURE)).toHaveCount(0);
    await expect(page.locator('html')).toHaveAttribute('data-startup-phase', 'ready');
    expect(await page.evaluate(() => window._cellucidViewer.isDisposed())).toBe(false);
    const observed = await recordUserFacingFailure(
      page,
      testInfo,
      `startup-${label}`,
    );
    expect(NO_DATASET_NAMES).toContain(observed.datasetName);
    // What the address asked for comes first: onboarding does not cover it.
    await expect(page.locator('#welcome-modal')).toBeHidden();
  });
}

/* ------------------------------------------------------------------ *
 * Transport failures: offline, slow, canceled
 * ------------------------------------------------------------------ */

/** The demo catalog's dataset whose file `serveOneMissing` leaves out. */
const MISSING = TRAJECTORY;

/**
 * The demo catalog served over HTTP, which every engine's reader worker asks,
 * with the file of one of its datasets (`isDefault`: its default) missing
 * until it is put back. Its entries state neither cells nor dimensions, so a
 * list of it reads each file.
 */
async function serveOneMissing(name, testInfo, { isDefault = false } = {}) {
  const files = Object.fromEntries(await Promise.all(
    ['datasets.json', ...[GOOD_DATASET, MIXED_DEFAULT, MISSING].map(({ id }) => `${id}.zarr.zip`)]
      .map(async file => [file, await readFile(path.join(fixturesDirectory, 'demo-catalog', file))]),
  ));
  const catalog = JSON.parse(files['datasets.json']);
  const datasets = catalog.datasets.map(({ cells: _cells, dimensions: _dimensions, ...entry }) => entry);
  files['datasets.json'] = JSON.stringify({ ...catalog, datasets, ...(isDefault ? { default: MISSING.id } : {}) });
  const { [`${MISSING.id}.zarr.zip`]: _left, ...present } = files;
  const fixture = `one-missing-${name}-${testInfo.project.name}`;
  return { ...writeServedFixture(fixture, present), putBack: () => writeServedFixture(fixture, files) };
}

test('a link to a dataset whose file cannot be read says so of that file, at startup and from the address bar, and opens no other', async ({
  page,
}, testInfo) => {
  const served = await serveOneMissing('link', testInfo, { isDefault: true });
  try {
    await page.goto(`/?data=${encodeURIComponent(served.root)}`, { waitUntil: 'domcontentloaded' });
    const failed = page.locator('.opening-overlay[data-state="failed"]');
    await expect(failed).toBeVisible();
    await expect(failed.locator('.opening-step')).toContainText(`${MISSING.id}.zarr.zip`);
    const said = await failed.locator('.opening-step').textContent();

    // Opened from the address bar over another link's dataset, the catalog,
    // whose default it is, says the same and opens nothing in its place.
    await page.goto(`/?data=${encodeURIComponent(`${GOOD_CATALOG}${GOOD_DATASET.id}.zarr.zip`)}`, { waitUntil: 'domcontentloaded' });
    await expectRenders(page, GOOD_DATASET);
    await page.locator('#data-address').fill(served.root);
    await page.locator('#data-address-open-btn').click();
    await expect(page.locator('#notification-center .notification-error')).toContainText(said);
    await expect(page.locator('#dataset-name')).toHaveText(NO_DATASET_NAMES[0]);
    await expect(page.locator('#dataset-select option[value^="dataset:link:"]')).toHaveCount(2);

    // Its file back, it is listed with the others and opens when chosen.
    served.putBack();
    await page.locator(CATALOG_NOTICE).getByRole('button', { name: 'Try again' }).click();
    await page.locator('#dataset-select').selectOption(`dataset:link:${MISSING.id}`);
    await expectRenders(page, MISSING);
  } finally {
    served.remove();
  }
});

test('a dataset of a linked catalog that cannot be read is named beside the list of the others and read again alone, by itself once back online', async ({
  page,
  context,
}, testInfo) => {
  // A file of the catalog that fails to read (a busy host, a file taken down)
  // costs the others nothing: they are listed, the open one chosen, and only
  // that dataset is missing.
  const served = await serveOneMissing('listed', testInfo);
  try {
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));

    await page.goto(`/?data=${encodeURIComponent(served.root)}&dataset=${GOOD_DATASET.id}`, { waitUntil: 'domcontentloaded' });
    await expectRenders(page, GOOD_DATASET);

    const notice = page.locator(CATALOG_NOTICE);
    await expect(notice).toBeVisible();
    await expect(notice).toContainText(MISSING.id);
    await expect(notice.getByRole('button', { name: 'Try again' })).toBeEnabled();
    await expect(page.locator('#notification-center')).not.toContainText('The dataset list could not be loaded');
    const select = page.locator('#dataset-select');
    const offered = select.locator('option[value^="dataset:link:"]');
    await expect(select).toBeEnabled();
    await expect(select).toHaveValue(`dataset:link:${GOOD_DATASET.id}`);
    await expect(offered).toHaveCount(2);

    // Another opens while that one is missing, which the notice still says.
    await select.selectOption(`dataset:link:${MIXED_DEFAULT.id}`);
    await expectRenders(page, MIXED_DEFAULT);
    await expect(notice).toContainText(MISSING.id);

    // Pressed while this computer is offline, Try again says so, and that
    // dataset is read again by itself once the connection is back: its file is
    // there by then.
    expect(errors).toEqual([]);
    await goOffline(context);
    await notice.getByRole('button', { name: 'Try again' }).click();
    await expect(notice).toContainText('This computer is offline');
    // WebKit reports the reader worker's code, which this offline browser
    // could not load, as a page error, whoever handles the worker's failure
    // (`helpers/offline.mjs`); nothing else is said while offline.
    expect(errors.splice(0).filter(error => error !== 'Importing a module script failed.')).toEqual([]);
    await expect(offered).toHaveCount(2);
    served.putBack();
    await context.setOffline(false);
    await expect(notice).toBeHidden();
    await expect(offered).toHaveCount(3);
    await expect(select).toHaveValue(`dataset:link:${MIXED_DEFAULT.id}`);
    await expectRenders(page, MIXED_DEFAULT);
    expect(errors).toEqual([]);
  } finally {
    served.remove();
  }
});

test('an offline dataset switch is reported and the session survives', async ({
  page,
  context,
}, testInfo) => {
  await page.goto(catalogUrl(GOOD_CATALOG, GOOD_DATASET.id), {
    waitUntil: 'domcontentloaded',
  });
  await dismissWelcome(page);
  await expectRenders(page, GOOD_DATASET);

  await goOffline(context);
  await page.locator('#dataset-select').selectOption(
    optionValue(MIXED_DEFAULT.id),
  );
  const errors = await captureFirstErrorNotification(page);
  await testInfo.attach('user-facing-failure-offline.json', {
    body: JSON.stringify({ errorNotifications: errors }, null, 2),
    contentType: 'application/json',
  });
  expect(errors.length).toBeGreaterThan(0);
  // This computer offline: the connection on this side, not the host.
  expect(errors.join('\n')).toContain(`"${MIXED_DEFAULT.name}" could not be opened: This computer is offline`);
  await expect(page.locator(CATALOG_NOTICE)).toContainText(
    `"${MIXED_DEFAULT.name}" could not be opened`,
  );
  await expectRenders(page, GOOD_DATASET);

  await context.setOffline(false);
  await page.locator('#dataset-select').selectOption(
    optionValue(MIXED_DEFAULT.id),
  );
  await expectRenders(page, MIXED_DEFAULT);
});

/* ------------------------------------------------------------------ *
 * Direct-file failures: wrong format, truncated, wrong directory, retry
 * ------------------------------------------------------------------ */

/** The person reads each error and dismisses it, so the next step waits for its own. */
async function dismissErrorNotifications(page) {
  const dismiss = page.locator('#notification-center .notification-error .notification-dismiss');
  for (let left = await dismiss.count(); left > 0; left -= 1) await dismiss.first().click();
  await expect(page.locator('#notification-center .notification-error')).toHaveCount(0);
}

test('a file that cannot be opened is refused, the dataset on screen stays, and a good file opens after', async ({
  page,
  browserName,
}, testInfo) => {
  await page.goto(catalogUrl(GOOD_CATALOG, GOOD_DATASET.id), {
    waitUntil: 'domcontentloaded',
  });
  await dismissWelcome(page);
  await expectRenders(page, GOOD_DATASET);

  await test.step('a truncated .h5ad file fails bounded and the previous dataset survives', async () => {
    const whole = await readFile(h5adFixturePath);
    const truncated = await derivedFile(
      testInfo,
      'truncated.h5ad',
      whole.subarray(0, Math.floor(whole.length / 3)),
    );
    await chooseFiles(page.locator('#user-data-file-input'), truncated);
    const errors = await captureFirstErrorNotification(page);
    await testInfo.attach('user-facing-failure-h5ad-truncated.json', {
      body: JSON.stringify({ errorNotifications: errors }, null, 2),
      contentType: 'application/json',
    });
    expect(errors.length).toBeGreaterThan(0);
    await expectRenders(page, GOOD_DATASET);
    await dismissErrorNotifications(page);
  });

  await test.step('a truncated Zarr ZIP archive fails bounded and the previous dataset survives', async () => {
    const whole = await readFile(zarrFixturePath);
    const truncated = await derivedFile(
      testInfo,
      'truncated.zarr.zip',
      whole.subarray(0, Math.floor(whole.length / 3)),
    );
    await chooseFiles(page.locator('#user-data-file-input'), truncated);
    const errors = await captureFirstErrorNotification(page);
    await testInfo.attach('user-facing-failure-zarr-truncated.json', {
      body: JSON.stringify({ errorNotifications: errors }, null, 2),
      contentType: 'application/json',
    });
    expect(errors.length).toBeGreaterThan(0);
    await expectRenders(page, GOOD_DATASET);
    await dismissErrorNotifications(page);
  });

  await test.step('a Zarr store folder chosen one level too high fails bounded', async () => {
    // Picking the folder that holds a store instead of the store itself is the
    // mistake a first-time user makes with a folder picker.
    await chooseFiles(
      page.locator('#user-data-folder-input'),
      path.join(fixturesDirectory, 'forms-catalog'),
    );

    const errors = await captureFirstErrorNotification(page);
    await testInfo.attach('user-facing-failure-zarr-parent-folder.json', {
      body: JSON.stringify({ errorNotifications: errors }, null, 2),
      contentType: 'application/json',
    });
    // WebKit's folder dialog leaves out hidden files, so there the listing is
    // refused for that before the reader sees it.
    expect(errors.join('\n')).toContain(
      browserName === 'webkit'
        ? "left out the folder's hidden files"
        : 'Select the .zarr folder itself',
    );
    await expectRenders(page, GOOD_DATASET);
    await dismissErrorNotifications(page);
  });

  await test.step('a folder of files Cellucid opens one by one is refused with their names, in every engine', async () => {
    // Files of two formats are no samples of one study and no Zarr store: no
    // engine left anything out, and the person is sent to File… with what the
    // folder holds.
    const first = await derivedFile(testInfo, 'mixed/a.h5ad', Buffer.from('h5ad'));
    await derivedFile(testInfo, 'mixed/b.loom', Buffer.from('loom'));
    await chooseFiles(page.locator('#user-data-folder-input'), path.dirname(first));

    const errors = await captureFirstErrorNotification(page);
    await testInfo.attach('user-facing-failure-folder-of-two-formats.json', {
      body: JSON.stringify({ errorNotifications: errors }, null, 2),
      contentType: 'application/json',
    });
    expect(errors.join('\n')).not.toContain('hidden files');
    expect(errors.join('\n')).toContain('It holds 2 files Cellucid opens one by one (a.h5ad, b.loom): open one with Open… › File…');
    await expectRenders(page, GOOD_DATASET);
    await dismissErrorNotifications(page);
  });

  await test.step('a non-h5ad file offered to the .h5ad picker fails bounded', async () => {
    const decoy = await derivedFile(
      testInfo,
      'not-really.h5ad',
      Buffer.from(
        'cell_id,cell_type\nAAACCTG-1,T cell\nAAACGGG-1,B cell\n',
        'utf8',
      ),
    );
    await chooseFiles(page.locator('#user-data-file-input'), decoy);
    const errors = await captureFirstErrorNotification(page);
    await testInfo.attach('user-facing-failure-h5ad-wrong-format.json', {
      body: JSON.stringify({ errorNotifications: errors }, null, 2),
      contentType: 'application/json',
    });
    expect(errors.join('\n')).toContain(
      'The selected file is not a valid HDF5 file, so it cannot be an AnnData (.h5ad) file. '
        + 'Save it again with anndata',
    );

    // The dataset that was already on screen must survive a rejected file, and a
    // real file must still load afterwards.
    await expectRenders(page, GOOD_DATASET);
    await dismissErrorNotifications(page);
    await chooseFiles(page.locator('#user-data-file-input'), h5adFixturePath);
    await expect(page.locator('#dataset-name')).toHaveText('current-ui-smoke');
    await expect
      .poll(() => page.evaluate(
        () => window._cellucidViewer.getPointCount(),
      ))
      .toBe(120);
  });

  await test.step('a rejected file can be fixed and re-picked without reloading', async () => {
    const retryPath = await derivedFile(
      testInfo,
      'retry-same-name.h5ad',
      Buffer.from('not an hdf5 file at all\n', 'utf8'),
    );
    await chooseFiles(page.locator('#user-data-file-input'), retryPath);
    expect((await captureFirstErrorNotification(page)).length)
      .toBeGreaterThan(0);

    // The rejected file must not stay selected: a stale value means the same
    // path fires no `change` event and the user's retry is silently dropped.
    await expect
      .poll(() => page.locator('#user-data-file-input').evaluate(input => ({
        fileCount: input.files.length,
        value: input.value,
      })))
      .toEqual({ fileCount: 0, value: '' });

    // Replace the bad file with a real one under the same name and retry. The
    // dataset is named after the file, so the fixed file arrives as
    // "retry-same-name" carrying the fixture's 120 cells.
    await derivedFile(
      testInfo,
      'retry-same-name.h5ad',
      await readFile(h5adFixturePath),
    );
    await chooseFiles(page.locator('#user-data-file-input'), retryPath);
    await expect(page.locator('#dataset-name')).toHaveText('retry-same-name');
    await expect(page.locator('#dataset-cells')).toHaveText('120');
    await expect
      .poll(() => page.evaluate(
        () => window._cellucidViewer.getPointCount(),
      ))
      .toBe(120);
  });
});

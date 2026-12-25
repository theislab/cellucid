/**
 * A session restores in an engine other than the one that saved it, and a
 * restore announces its outcome once — except a sample's own view, which is
 * part of opening the sample and restores without a word.
 *
 * A camera state carries two representations: the orbit half and the
 * free-fly half. Only the one its navigation mode drives is authoritative; the
 * viewer reports the other by deriving it through `Math.sin`, `Math.atan2` and
 * `Math.asin`, whose last bits ECMAScript leaves to the engine (WebKit derives
 * a live-camera pitch of `-0.16539816339745403` where Chromium and Firefox
 * derive `-0.16539816339745406`). A restore that compared the derived half bit
 * for bit would refuse the camera, and then re-assert the same unreachable
 * camera from its rollback, so a sample view saved in WebKit would open with
 * "Multiview restoration failed and graph rollback was incomplete." in every
 * other engine.
 *
 * These specs reproduce that portably: they save a session in the engine under
 * test and move the derived half by one unit in the last place, which is what
 * a different engine's derivation looks like.
 *
 * The same restores also count their notifications. A successful restore
 * publishes "Session fully restored." once (not also as its own progress entry
 * and again as a second toast), and Load State adds no "Session loaded
 * successfully" on top. A failed published sample view is announced once: by
 * the restore's progress entry or by "Sample view unavailable", not both. A
 * published sample view that applies says nothing: the person opened a
 * sample, not a session, so its camera landing is the only sign.
 */
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { expect, test } from './helpers/test.mjs';
import { cameraStatesIn, rewriteShownValue, sessionManifest, startingViewBytes } from './helpers/session-files.mjs';
import { ENCODED_SAMPLE_CATALOG_URL, SAMPLE_ORIGIN } from './helpers/origins.mjs';
import { expectStarted } from './helpers/start.mjs';
import { openCollapsedPanels } from './helpers/panels.mjs';
import { clickSaveSession, clickLoadSession } from './helpers/session-buttons.mjs';
import { chooseFiles } from './helpers/file-input.mjs';
import { notificationsMark, notificationsShown } from './helpers/what-pages-said.mjs';
import { waitForHistory } from './helpers/state-history.mjs';

const DATASET_URL =
  `/?sampleCatalog=${ENCODED_SAMPLE_CATALOG_URL}`
  + '&dataset=current-ui&acceptance=session-restore-portability-ci';

const CATALOG_PATH = path.join(
  path.dirname(fileURLToPath(import.meta.url)),
  'fixtures',
  'catalog',
  'datasets.json',
);

const RESTORED = 'Session fully restored.';

// Errors of the page. The loads its navigations stop in the document they
// leave never reach these listeners (`helpers/leaving-document.mjs`).
function observeProductErrors(page) {
  const errors = [];
  page.on('console', message => {
    if (message.type() === 'error') errors.push(`console: ${message.text()}`);
  });
  page.on('pageerror', error => errors.push(`page: ${error.stack || error.message}`));
  return errors;
}

/** Open the start dataset. */
async function openDataset(page) {
  await page.goto(DATASET_URL, { waitUntil: 'domcontentloaded' });
  await expectStarted(page);
  await openCollapsedPanels(page);
  await expect(page.locator('#dataset-name')).toHaveText(
    'Current UI fixture',
  );
}

/**
 * Pose the live camera the way the He sample view is posed, in the mode the
 * viewer is in, so its derived half goes through the transcendental functions.
 */
async function poseCamera(page) {
  await page.evaluate(() => {
    const viewer = window._cellucidViewer;
    const camera = viewer.getCameraState();
    viewer.setCameraState({
      ...camera,
      orbit: {
        ...camera.orbit,
        radius: 2.353322246692734,
        targetRadius: 2.353322246692734,
        theta: 0.530398163397444,
        phi: 1.4053981633974426,
      },
    });
  });
}

async function saveSession(page, testInfo, name) {
  const downloadPromise = page.waitForEvent('download');
  await clickSaveSession(page);
  const download = await downloadPromise;
  const sessionPath = testInfo.outputPath(name);
  await download.saveAs(sessionPath);
  return readFile(sessionPath);
}

/** One unit in the last place, away from zero. */
function nextUp(value) {
  return value === 0 ? Number.MIN_VALUE : value * (1 + Number.EPSILON);
}

/**
 * A saved session whose shown values are edited (`edits`: domain id → edit
 * of a copy of its value) and, with `startingView`, published as the
 * dataset's starting view (`helpers/session-files.mjs`).
 */
async function rewriteSession(bytes, edits, { startingView = false } = {}) {
  let rewritten = bytes;
  for (const [domain, edit] of Object.entries(edits)) rewritten = await rewriteShownValue(rewritten, domain, edit);
  return startingView ? startingViewBytes(rewritten) : rewritten;
}

/**
 * Move every derived camera half by one ULP: what the same pose looks like
 * when another engine computed the half the navigation mode does not drive.
 */
function deriveInAnotherEngine(camera) {
  if (camera.navigationMode === 'free') {
    for (const key of ['radius', 'targetRadius', 'theta', 'phi']) {
      camera.orbit[key] = nextUp(camera.orbit[key]);
    }
  } else {
    camera.freefly.position = camera.freefly.position.map(nextUp);
    camera.freefly.yaw = nextUp(camera.freefly.yaw);
    camera.freefly.pitch = nextUp(camera.freefly.pitch);
  }
}

/**
 * What the page said is read from the one record of its notifications
 * (`helpers/what-pages-said.mjs`): each kept past its removal, a toast that
 * expires included, and a progress entry that completes or fails in place
 * one notification. A step reads what the page published since it began
 * (`beginStep`); a navigation begins a new record.
 */
const stepMarks = new WeakMap();

async function beginStep(page) {
  stepMarks.set(page, await notificationsMark(page));
}

/** Title and message, now, of every notification published since the step began. */
async function publishedNotifications(page) {
  const notices = await notificationsShown(page, { since: stepMarks.get(page) ?? null });
  return notices.map(({ type, title, message }) => ({ type, title, message }));
}

async function expectAnnounced(page, predicate, count, description) {
  await expect.poll(
    async () => (await publishedNotifications(page)).filter(predicate).length,
    { message: description },
  ).toBeGreaterThanOrEqual(count === 0 ? 0 : 1);
  const matches = (await publishedNotifications(page)).filter(predicate);
  expect(matches, description).toHaveLength(count);
}

/** Every camera state the views and the cameras hold, each moved as another engine derives it. */
const moveDerivedCameraBits = Object.freeze({
  views: value => cameraStatesIn(value).forEach(deriveInAnotherEngine),
  camera: value => cameraStatesIn(value).forEach(deriveInAnotherEngine),
});

/** A select setting given a value its control does not offer; false when the value holds none. */
function breakFirstSelect(value) {
  if (value === null || typeof value !== 'object' || ArrayBuffer.isView(value)) return false;
  if (value.type === 'select' && typeof value.value === 'string') {
    value.value = 'not-an-offered-option';
    return true;
  }
  return Object.values(value).some(breakFirstSelect);
}

/** A load that put back every part: said alone, or after what it was loaded beside. */
const restored = ({ message }) => message.endsWith(RESTORED);
/** A session load's own card, ended in a failure. */
const loadingFailed = ({ title, type }) => type === 'error' && title.startsWith('Load the ');
const sampleViewUnavailable = ({ title }) => title === 'Sample view unavailable';

async function readLiveOrbit(page) {
  return page.evaluate(() => window._cellucidViewer.getCameraState().orbit);
}

test('a session saved by another engine restores, and says so once', async ({
  page,
}, testInfo) => {
  const productErrors = observeProductErrors(page);
  await openDataset(page);
  await poseCamera(page);
  const savedOrbit = await readLiveOrbit(page);
  // A kept view, so the multiview graph replays and re-applies the live
  // camera after it.
  await page.locator('#split-keep-view-btn').click();
  // The live view's row is there before the keep: the kept view is the second row.
  await expect(page.locator('#split-view-badges-list .split-badge')).toHaveCount(2);

  const sessionBytes = await rewriteSession(
    await saveSession(page, testInfo, 'saved.cellucid-session'),
    moveDerivedCameraBits,
  );

  // Drift the camera so the restore has something to put back.
  await page.evaluate(() => {
    const viewer = window._cellucidViewer;
    const camera = viewer.getCameraState();
    viewer.setCameraState({
      ...camera,
      orbit: { ...camera.orbit, radius: camera.orbit.radius * 1.7 },
    });
  });
  await beginStep(page);

  const chooserPromise = page.waitForEvent('filechooser');
  await clickLoadSession(page);
  const chooser = await chooserPromise;
  await chooser.setFiles({
    name: 'other-engine.cellucid-session',
    mimeType: 'application/octet-stream',
    buffer: sessionBytes,
  });

  await expectAnnounced(
    page,
    restored,
    1,
    'a successful restore is announced exactly once',
  );
  // Load State adds no third announcement of the same event, and the offer to undo the load
  // is not a second notice of it. One notice says how the load ended: the restore,
  // what it added beside the histories shown, and Undo. (The load's progress card, of the same title and
  // published only when the read outlasts NOTICE_AFTER_MS, gives way to it and says nothing of the outcome.)
  expect((await publishedNotifications(page)).filter(notice => notice.type !== 'progress' && notice.type !== 'loading')).toEqual([
    { type: 'success', title: 'Load the session file', message: `Loaded "History 1 (shared)" beside yours. ${RESTORED}` },
  ]);
  // The kept view comes back beside the live view.
  await expect(page.locator('#split-view-badges-list .split-badge')).toHaveCount(2);
  expect(await readLiveOrbit(page)).toEqual(savedOrbit);
  expect(productErrors).toEqual([]);
});

test('a session saved on one route restores on the same dataset opened from a link', async ({
  page,
}, testInfo) => {
  // A session belongs to the dataset, not to the way it was opened: the same
  // catalog opened from a web address (another origin, the link source)
  // accepts a session saved on the sample catalog.
  const productErrors = observeProductErrors(page);
  await openDataset(page);
  await poseCamera(page);
  const savedOrbit = await readLiveOrbit(page);
  const sessionBytes = await saveSession(page, testInfo, 'catalog.cellucid-session');

  const link = `${SAMPLE_ORIGIN}/tests/browser/fixtures/catalog/`;
  await page.goto(
    `/?sampleCatalog=${ENCODED_SAMPLE_CATALOG_URL}&data=${encodeURIComponent(link)}&dataset=current-ui`,
    { waitUntil: 'domcontentloaded' },
  );
  await openCollapsedPanels(page);
  await expect(page.locator('#dataset-name')).toHaveText('Current UI fixture');
  await beginStep(page);

  const chooserPromise = page.waitForEvent('filechooser');
  await clickLoadSession(page);
  const chooser = await chooserPromise;
  await chooser.setFiles({
    name: 'catalog.cellucid-session',
    mimeType: 'application/octet-stream',
    buffer: sessionBytes,
  });

  await expectAnnounced(page, restored, 1, 'the session restores on the linked copy');
  expect(await readLiveOrbit(page)).toEqual(savedOrbit);
  expect(productErrors).toEqual([]);
});

async function loadSessionFile(page, name, bytes) {
  const chooserPromise = page.waitForEvent('filechooser');
  await clickLoadSession(page);
  const chooser = await chooserPromise;
  await chooser.setFiles({
    name,
    mimeType: 'application/octet-stream',
    buffer: bytes,
  });
}

// The manifest records where the dataset was opened from, so loading the
// session with another dataset (or none) open opens its own one first.
test('a session reopens the sample it records', async ({ page }, testInfo) => {
  const productErrors = observeProductErrors(page);
  await openDataset(page);
  await poseCamera(page);
  const sampleOrbit = await readLiveOrbit(page);
  const sampleSession = await saveSession(page, testInfo, 'sample.cellucid-session');
  expect((await sessionManifest(sampleSession)).source).toEqual({
    kind: 'sample',
    dataset: 'current-ui',
  });

  await page.locator('#dataset-select').selectOption('__none__');
  await expect(page.locator('#dataset-name')).not.toHaveText(
    'Current UI fixture',
  );
  await beginStep(page);
  await loadSessionFile(page, 'sample.cellucid-session', sampleSession);
  await expectAnnounced(page, restored, 1, 'the sample reopens and restores');
  await expect(page.locator('#dataset-name')).toHaveText('Current UI fixture');
  expect(await readLiveOrbit(page)).toEqual(sampleOrbit);
  expect(productErrors).toEqual([]);
});

test('a session reopens the link it records', async ({ page }, testInfo) => {
  const productErrors = observeProductErrors(page);
  // The sample's file, linked by its address: it states its id (current-ui).
  const link = `${SAMPLE_ORIGIN}/tests/browser/fixtures/catalog/current-ui.h5ad`;
  await page.goto(`/?sampleCatalog=${ENCODED_SAMPLE_CATALOG_URL}&data=${encodeURIComponent(link)}`, {
    waitUntil: 'domcontentloaded',
  });
  await openCollapsedPanels(page);
  await expect(page.locator('#dataset-name')).toHaveText('Current UI fixture');
  await poseCamera(page);
  const linkOrbit = await readLiveOrbit(page);
  const linkSession = await saveSession(page, testInfo, 'link.cellucid-session');
  expect((await sessionManifest(linkSession)).source).toEqual({
    kind: 'link',
    locator: link,
    dataset: expect.any(String),
  });

  await openDataset(page);
  await page.locator('#dataset-select').selectOption('__none__');
  await expect(page.locator('#dataset-name')).not.toHaveText(
    'Current UI fixture',
  );
  await beginStep(page);
  await loadSessionFile(page, 'link.cellucid-session', linkSession);
  await expectAnnounced(page, restored, 1, 'the link reopens and restores');
  await expect(page.locator('#data-address')).toHaveValue(link);
  await expect(page.locator('#dataset-name')).toHaveText('Current UI fixture');
  expect(await readLiveOrbit(page)).toEqual(linkOrbit);
  expect(productErrors).toEqual([]);
});

async function servePublishedDefault(page, stateBytes) {
  const catalog = JSON.parse(await readFile(CATALOG_PATH, 'utf8'));
  catalog.datasets[0].session = {
    path: 'current-ui.cellucid-session',
    bytes: stateBytes.byteLength,
    sha256: createHash('sha256').update(stateBytes).digest('hex'),
  };
  await page.route('**/tests/browser/fixtures/catalog/datasets.json', route =>
    route.fulfill({
      body: JSON.stringify(catalog),
      contentType: 'application/json',
      status: 200,
    }));
  await page.route(
    '**/tests/browser/fixtures/catalog/current-ui.cellucid-session',
    route => route.fulfill({
      body: stateBytes,
      contentType: 'application/octet-stream',
      status: 200,
    }),
  );
}

/** The lit view `savedLitView` saved: its session's bytes and its orbit. */
let litView = null;

/**
 * The session the tests below publish variants of, and the orbit it holds:
 * saved once in a worker, by the first of them that runs there.
 */
async function savedLitView(page, testInfo) {
  if (litView !== null) return litView;
  await openDataset(page);
  // The sample is 2-D: with no view of its own it opens with flat dots. The
  // view saved here is lit, as a person may keep it.
  await expect(page.locator('#lighting-strength')).toHaveValue('0');
  await page.locator('#lighting-strength').fill('45');
  await page.locator('#lighting-strength').dispatchEvent('input');
  await poseCamera(page);
  const savedOrbit = await readLiveOrbit(page);
  litView = { savedOrbit, saved: await saveSession(page, testInfo, 'published.cellucid-session') };
  return litView;
}

/** The sample's starting view from here on: `stateBytes`. */
async function publish(page, stateBytes) {
  await page.unrouteAll({ behavior: 'wait' });
  await servePublishedDefault(page, stateBytes);
}

/** The page started on the sample with `stateBytes` as its starting view. */
async function openPublished(page, stateBytes) {
  await publish(page, stateBytes);
  await page.goto(DATASET_URL, { waitUntil: 'domcontentloaded' });
  await expectStarted(page);
  await openCollapsedPanels(page);
}

test('a published sample view: applied without a word, and one of an earlier version with what it skipped', async ({
  page,
}, testInfo) => {
  const productErrors = observeProductErrors(page);
  const { saved, savedOrbit } = await savedLitView(page, testInfo);

  await test.step('a published sample view saved by another engine applies, without a word', async () => {
    const errorsBefore = productErrors.length;
    await openPublished(page, await rewriteSession(saved, moveDerivedCameraBits, { startingView: true }));
    await expect(page.locator('html')).toHaveAttribute(
      'data-startup-phase',
      'ready',
    );
    await expect.poll(
      () => readLiveOrbit(page),
      { message: 'the sample view moves the camera to its saved pose' },
    ).toEqual(savedOrbit);
    // A saved view keeps its own lighting, drawn so.
    await expect(page.locator('#lighting-strength')).toHaveValue('45');
    expect(await page.evaluate(() => window._cellucidViewer.getRenderState().lightingStrength)).toBe(0.45);
    const published = await publishedNotifications(page);
    expect(
      published.filter(restored),
      'a sample view is part of opening the sample, not a session to announce',
    ).toEqual([]);
    expect(published.filter(sampleViewUnavailable)).toEqual([]);
    expect(published.filter(loadingFailed)).toEqual([]);
    expect(productErrors.slice(errorsBefore)).toEqual([]);
  });

  await test.step('a stale published sample view applies what fits and says what it skipped, never failing the view', async () => {
    // A Figure export record of another version is skipped whole, a choice
    // the control does not offer and a control this version does not have
    // are skipped alone, and a control the view lacks (added since) keeps the
    // page's value without a word; the rest of the view still applies.
    const errorsBefore = productErrors.length;
    let rewroteSelect = null;
    let lacked = null;
    const stateBytes = await rewriteSession(
      saved,
      {
        settings: value => {
          value.figureExport = { ...value.figureExport, version: 1 };
          // And a choice this version's control does not offer (not the
          // background, which a starting view leaves as shown).
          const applied = Object.entries(value.controls).filter(([id]) => id !== 'background-select');
          rewroteSelect = applied.find(([, control]) => breakFirstSelect(control))?.[0] ?? null;
          lacked = applied.find(([id, control]) => id !== rewroteSelect && control.type === 'checkbox')?.[0] ?? null;
          delete value.controls[lacked];
          value.controls['control-of-a-later-version'] = { type: 'checkbox', checked: true };
        },
      },
      { startingView: true },
    );
    expect(rewroteSelect, 'the saved session must contain a select').not.toBeNull();
    expect(lacked, 'the saved session must contain a switch').not.toBeNull();
    await openPublished(page, stateBytes);
    await expect(page.locator('html')).toHaveAttribute('data-startup-phase', 'ready');
    await expect.poll(
      () => readLiveOrbit(page),
      { message: 'the sample view moves the camera to its saved pose' },
    ).toEqual(savedOrbit);
    const skippedNotice = ({ message }) => /^3 saved settings could not be used/.test(message);
    await expectAnnounced(page, skippedNotice, 1, 'the three settings it skipped are said once, in one line');
    // Each skipped setting is named under Details, one a line, as a person
    // opens them; the one the view lacks is not among them.
    const card = page.locator('.notification').filter({ hasText: /3 saved settings could not be used/ });
    await card.locator('.notification-details > summary').click();
    const details = await card.locator('.notification-details-text').evaluate(element => element.textContent);
    const named = details.split('\n').map(line => line.slice(0, line.indexOf(':')));
    expect(named).toHaveLength(3);
    expect(named).toContain('control-of-a-later-version');
    expect(named).toContain('Figure export settings');
    expect(named.every(name => name.length > 0 && !name.includes(lacked)), `${rewroteSelect} is the third, named`).toBe(true);
    const published = await publishedNotifications(page);
    expect(published.filter(sampleViewUnavailable)).toEqual([]);
    expect(published.filter(loadingFailed)).toEqual([]);
    expect(productErrors.slice(errorsBefore).filter(text => !/saved setting/.test(text))).toEqual([]);
  });
});

test('a published sample view of another session format: the dataset opens on its default view, with one short line', async ({
  page,
}, testInfo) => {
  const productErrors = observeProductErrors(page);
  const { saved } = await savedLitView(page, testInfo);
  // The app goes live after its tests and the datasets with their push: the
  // app of before meets a new view, or a new app an old one. No format is read but this one, and
  // nothing about formats reaches the person.
  const signature = Buffer.from('CELLUCID_SESSION/5\n');
  expect(saved.subarray(0, signature.length).equals(signature)).toBe(true);
  for (const prefix of ['CELLUCID_SESSION/3\n', 'CELLUCID_SESSION/9\n']) {
    await openPublished(page, Buffer.concat([Buffer.from(prefix), saved.subarray(signature.length)]));
    await expect(page.locator('#dataset-name')).toHaveText('Current UI fixture');
    await expectAnnounced(
      page,
      ({ message }) => /starting view isn’t available right now/.test(message),
      1,
      `${prefix.trim()}: one short line`,
    );
    const published = await publishedNotifications(page);
    expect(published.filter(sampleViewUnavailable)).toEqual([]);
    expect(published.filter(loadingFailed)).toEqual([]);
    expect(published.filter(({ message }) => /session format|earlier version|newer version/i.test(message))).toEqual([]);
    await expect(page.locator('#notification-center .notification-error')).toHaveCount(0);
    // The dataset's own opening: flat dots.
    await expect(page.locator('#lighting-strength')).toHaveValue('0');
    // The dataset's history starts from what is shown, after the line is said.
    await waitForHistory(page);
  }
  expect(productErrors).toEqual([]);
});

test('a published sample view: applied from a linked catalog, and said once when it cannot be applied', async ({
  page,
}, testInfo) => {
  const productErrors = observeProductErrors(page);
  const { saved, savedOrbit } = await savedLitView(page, testInfo);

  await test.step('a published sample view applies when its catalog is opened from a link', async () => {
    // datasets.json is one format however it is opened: the same catalog
    // linked with ?data= applies the default session it names.
    const errorsBefore = productErrors.length;
    await publish(page, await rewriteSession(saved, {}, { startingView: true }));
    const link = `${SAMPLE_ORIGIN}/tests/browser/fixtures/catalog/`;
    await page.goto(`/?sampleCatalog=${ENCODED_SAMPLE_CATALOG_URL}&data=${encodeURIComponent(link)}`, { waitUntil: 'domcontentloaded' });
    await openCollapsedPanels(page);
    await expect(page.locator('html')).toHaveAttribute('data-startup-phase', 'ready');
    await expect(page.locator('#dataset-name')).toHaveText('Current UI fixture');
    await expect.poll(
      () => readLiveOrbit(page),
      { message: 'the linked catalog applies its starting view' },
    ).toEqual(savedOrbit);
    expect(
      (await publishedNotifications(page)).filter(restored),
      'a starting view restores without a word',
    ).toEqual([]);
    expect(productErrors.slice(errorsBefore)).toEqual([]);
  });

  // Last: it ends on a file of this computer, not on the sample.
  await test.step('a published sample view that cannot be applied is reported once', async () => {
    let brokeCamera = false;
    const stateBytes = await rewriteSession(
      saved,
      {
        // A camera no view can take (a negative distance): refused when the
        // cameras are put back, after the file has been read. Not a setting: a
        // saved setting this version cannot use is said and left as shown, and
        // never fails the view.
        camera: value => {
          for (const state of cameraStatesIn(value)) {
            state.orbit.radius = -1;
            state.orbit.targetRadius = -1;
            brokeCamera = true;
          }
        },
      },
      { startingView: true },
    );
    expect(brokeCamera, 'the saved session must hold a camera').toBe(true);
    await openPublished(page, stateBytes);
    await expectAnnounced(
      page,
      sampleViewUnavailable,
      1,
      'the failed sample view is announced exactly once',
    );
    const published = await publishedNotifications(page);
    expect(
      published.filter(loadingFailed),
      'the restore progress entry must not repeat the sample-view failure',
    ).toEqual([]);
    expect(published.filter(restored)).toEqual([]);

    // The notice is about this dataset; the next opening withdraws it, so it
    // never reads as the next dataset's.
    const unavailable = page.locator('#notification-center .notification').filter({ hasText: 'Sample view unavailable' });
    await expect(unavailable).toHaveCount(1);
    await chooseFiles(
      page.locator('#user-data-file-input'),
      path.join(path.dirname(fileURLToPath(import.meta.url)), 'fixtures', 'current-ui-smoke.zarr.zip'),
    );
    await expect(page.locator('#notification-center .notification-success').filter({ hasText: /Opened .+: 120 cells/ })).toHaveCount(1);
    await expect(unavailable).toHaveCount(0);
  });
});

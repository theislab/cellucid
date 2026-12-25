import { readFile } from 'node:fs/promises';

import { closeContextWithApplicationRetirement, expect, test } from './helpers/test.mjs';
import { appUrl, ENCODED_SAMPLE_CATALOG_URL } from './helpers/origins.mjs';
import { expectStarted } from './helpers/start.mjs';
import { openCollapsedPanels } from './helpers/panels.mjs';
import { chooseNavigationMode, waitForDatasetReady, waitForPageAtRest, whenActionsDone } from './helpers/dataset-ready.mjs';
import { installMultiDimensionFixture } from './helpers/multi-dimension-fixture.mjs';
import { clickSaveSession } from './helpers/session-buttons.mjs';
import { startingViewBytes } from './helpers/session-files.mjs';

const PREPARED_DATASET_URL =
  `/?sampleCatalog=${ENCODED_SAMPLE_CATALOG_URL}&dataset=current-ui&acceptance=free-fly-camera-reset`;

function readPose(page) {
  return page.evaluate(() => {
    const viewer = window._cellucidViewer;
    const state = viewer.getCameraState();
    const { position, yaw, pitch } = state.freefly;
    const forward = [
      Math.cos(pitch) * Math.cos(yaw),
      Math.sin(pitch),
      Math.cos(pitch) * Math.sin(yaw),
    ];
    const toTarget = state.orbit.target.map((value, index) => value - position[index]);
    const length = Math.hypot(...toTarget);
    return {
      mode: viewer.getNavigationMode(),
      alignment: forward.reduce(
        (sum, value, index) => sum + value * (toTarget[index] / length),
        0,
      ),
      theta: state.orbit.theta,
      phi: state.orbit.phi,
      radius: state.orbit.radius,
    };
  });
}

/**
 * Click Reset camera and wait for the action it dispatches (`camera.reset`)
 * to finish: the button only dispatches it, so the pose changes after the
 * click has returned.
 */
async function resetCamera(page) {
  await page.evaluate(async () => {
    const { getActions } = await import('/assets/js/app/actions/index.js');
    window.__resetDone = new Promise((resolve, reject) => {
      const stop = getActions().subscribe(event => {
        if (event.type !== 'camera.reset' || (event.kind !== 'done' && event.kind !== 'failed')) return;
        stop();
        if (event.kind === 'done') resolve(); else reject(event.error);
      });
    });
  });
  await page.locator('#reset-camera-btn').click();
  await page.evaluate(() => window.__resetDone);
}

test('R and Reset camera in free-fly both return to the pose the dataset opened with, looking at the data, and keep free-fly', async ({ page }) => {
  await page.goto(PREPARED_DATASET_URL, { waitUntil: 'domcontentloaded' });
  await expectStarted(page);
  await openCollapsedPanels(page);
  await expect(page.locator('#dataset-name')).toHaveText('Current UI fixture');

  // The fixture is a 2-D embedding: Planar, its dimension's mode.
  await resetCamera(page);
  const fromStart = await readPose(page);
  expect(fromStart.mode).toBe('planar');

  await chooseNavigationMode(page, 'free');
  await page.evaluate(() => document.activeElement?.blur());
  await page.keyboard.press('r');
  await whenActionsDone(page);
  const freeReset = await readPose(page);
  expect(freeReset.mode).toBe('free');
  expect(freeReset.alignment).toBeGreaterThan(0.999999);

  // The button is R: the free-fly pose the dataset opened with (for a 2-D
  // view, the eye in front of the plane), looking at the data.
  await resetCamera(page);
  const fromFree = await readPose(page);
  expect(fromFree.mode).toBe('free');
  expect(fromFree.alignment).toBeGreaterThan(0.999999);
  // Free-fly positions are float32 vectors, so the round trip is exact to
  // float32 precision, not float64.
  expect(fromFree.theta).toBeCloseTo(freeReset.theta, 6);
  expect(fromFree.phi).toBeCloseTo(freeReset.phi, 6);
  expect(fromFree.radius).toBeCloseTo(freeReset.radius, 6);
  expect(fromFree.radius).toBeCloseTo(fromStart.radius, 6);
});

test('Reset camera returns a sample to the camera its published session opened with, and keeps the look the person chose', async ({ page, browser }) => {
  const published = { root: appUrl('/tests/browser/fixtures/generated-published-camera/'), datasetId: 'published-camera', name: 'Published camera', cellCount: 700 };
  const open = async (shown, session) => {
    await installMultiDimensionFixture(shown, { ...published, session });
    await shown.goto(`/?sampleCatalog=${encodeURIComponent(published.root)}&dataset=${published.datasetId}`, { waitUntil: 'domcontentloaded' });
    await expectStarted(shown);
    await waitForDatasetReady(shown, published.cellCount);
    await openCollapsedPanels(shown);
    await waitForPageAtRest(shown);
  };
  const camera = shown => shown.evaluate(() => {
    const { orbit } = window._cellucidViewer.getCameraState();
    return { radius: orbit.radius, theta: orbit.theta, phi: orbit.phi, target: orbit.target };
  });
  const dispatch = (shown, type, params) => shown.evaluate(async ([name, args]) => {
    const { getActions } = await import('/assets/js/app/actions/index.js');
    const outcome = await getActions().dispatch(name, args);
    if (outcome.error) throw new Error(outcome.error);
  }, [type, params]);
  const move = async (shown, nearer, turn) => dispatch(shown, 'camera.set', {
    view: 'View 1',
    camera: await shown.evaluate(([factor, angle]) => {
      const state = window._cellucidViewer.getCameraState();
      const radius = state.orbit.radius * factor;
      return { ...state, orbit: { ...state.orbit, radius, targetRadius: radius, theta: state.orbit.theta + angle } };
    }, [nearer, turn]),
  });

  // Whoever publishes the sample saves the session it opens with, in a browser of their own.
  const author = await browser.newContext();
  const authored = await author.newPage();
  await open(authored, null);
  const framed = await camera(authored);
  await move(authored, 0.6, 0.5);
  const download = authored.waitForEvent('download');
  await clickSaveSession(authored);
  const session = await startingViewBytes(await readFile(await (await download).path()));
  await closeContextWithApplicationRetirement(author);

  await open(page, session);
  const display = () => page.evaluate(() => Object.fromEntries(
    ['point-size', 'background-select', 'lighting-strength'].map(id => [id, document.getElementById(id).value])
  ));
  const opened = { display: await display(), camera: await camera(page) };
  expect(opened.camera.radius, 'the session\'s camera').toBeCloseTo(framed.radius * 0.6, 6);
  await dispatch(page, 'setting.set', { setting: 'point-size', value: 7 });
  await dispatch(page, 'setting.set', { setting: 'background-select', value: opened.display['background-select'] === 'white' ? 'black' : 'white' });
  await dispatch(page, 'setting.set', { setting: 'lighting-strength', value: opened.display['lighting-strength'] === '0' ? 30 : 0 });
  const chosen = await display();
  expect(chosen).not.toEqual(opened.display);
  await move(page, 1.6, 0.8);
  expect((await camera(page)).radius).not.toBeCloseTo(opened.camera.radius, 3);

  await resetCamera(page);
  const after = await camera(page);
  expect(after.radius, 'the session\'s camera, not the default framing').toBeCloseTo(opened.camera.radius, 6);
  expect(after.theta).toBeCloseTo(opened.camera.theta, 6);
  expect(after.phi).toBeCloseTo(opened.camera.phi, 6);
  after.target.forEach((value, index) => expect(value).toBeCloseTo(opened.camera.target[index], 6));
  expect(await display(), 'Reset camera keeps the look').toEqual(chosen);
});

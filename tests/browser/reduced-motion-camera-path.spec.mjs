import { createHash } from 'node:crypto';
import {
  closeContextWithApplicationRetirement,
  expect,
  test,
} from './helpers/test.mjs';
import {
  APP_ORIGIN,
  ENCODED_SAMPLE_CATALOG_URL,
} from './helpers/origins.mjs';
import { sceneQuietness } from './helpers/frame-scheduling.mjs';
import { waitForPageAtRest, whenActionsShown } from './helpers/dataset-ready.mjs';
import { clickOnEdge } from './helpers/split-clicks.mjs';
import { expectStarted } from './helpers/start.mjs';
import { WITHOUT_NOTICES } from './helpers/what-pages-said.mjs';

const PREPARED_DATASET_URL =
  `${APP_ORIGIN}/?sampleCatalog=${ENCODED_SAMPLE_CATALOG_URL}&dataset=current-ui&acceptance=reduced-motion-camera-path-ci`;

const VIEWPORT = { width: 1440, height: 1000 };
const CANVAS_CLIP = { x: 420, y: 260, width: 480, height: 380 };
// Sampling a frame is a screenshot, and on a hosted runner with no GPU one
// costs far more than the wait between samples — so the sample count, not the
// interval, is what this test's wall-clock is made of. Four samples spaced
// 300 ms apart watch for 1.2 s, at half the screenshots of eight 150 ms
// apart. Reduced motion is the case that has to take all of
// them; ordinary playback stops as soon as two samples differ, which is the
// whole of what it asserts.
const SAMPLE_COUNT = 4;
const SAMPLE_INTERVAL_MS = 300;
// Long enough that a sample falls into the path wherever a screenshot takes a
// second or two. Where the path has ended before the first one, its endpoint is
// the second picture beside the idle one: no result depends on this length.
const PATH_DURATION_SECONDS = 8;

function observeProductErrors(page) {
  const errors = [];
  page.on('console', message => {
    if (message.type() === 'error') errors.push(`console: ${message.text()}`);
  });
  page.on('pageerror', error => {
    errors.push(`page: ${error.stack || error.message}`);
  });
  page.on('response', response => {
    if (response.status() >= 400) {
      errors.push(`http ${response.status()}: ${response.url()}`);
    }
  });
  return errors;
}

async function hashCanvas(page) {
  const buffer = await page.screenshot({ clip: CANVAS_CLIP, ...WITHOUT_NOTICES });
  return createHash('sha256').update(buffer).digest('hex');
}

async function waitForViewerPaint(page) {
  // Camera publication is synchronous; the viewer consumes it on a later
  // animation frame. Two boundaries cover both the viewer frame and the
  // compositor handoff before a screenshot observes the result.
  await page.evaluate(() => new Promise(resolve => {
    requestAnimationFrame(() => requestAnimationFrame(resolve));
  }));
}

/**
 * Before the next click in the sidebar: the opening over, and the page
 * showing the spec's last step (`whenActionsShown`). Every Camera Path control
 * is a recorded step, and the History panel above the Camera Path draws its
 * row on a later frame, moving every control below it (on Linux WebKit Apply
 * aimed at y 627 with its box at 617-637 was released with it at 641-661, on the
 * "End with a return to the first keyframe" row).
 */
async function settle(page) {
  await waitForPageAtRest(page);
  await whenActionsShown(page);
}

/**
 * Build a two-keyframe path with a known duration, then park the camera away
 * from both keyframes so "reached the end" is distinguishable from "stayed put".
 */
async function preparePath(page) {
  await page.goto(PREPARED_DATASET_URL, { waitUntil: 'domcontentloaded' });
  await expectStarted(page);
  await expect(page.locator('#dataset-name')).toHaveText(
    'Current UI fixture'
  );

  await page.locator('#cinematic-camera-section').evaluate(element => {
    if (!(element instanceof HTMLDetailsElement)) {
      throw new TypeError('Camera Path section must be details');
    }
    element.open = true;
  });

  // The opening is over and the section is drawn open.
  await settle(page);
  await page.locator('#cinematic-save-btn').click();
  await page.evaluate(() => {
    const viewer = window._cellucidViewer;
    const state = viewer.getCameraState();
    state.orbit.theta += 1.4;
    state.orbit.phi = 1.1;
    state.orbit.radius *= 1.9;
    state.orbit.targetRadius = state.orbit.radius;
    viewer.setCameraState(state);
  });
  await settle(page);
  await page.locator('#cinematic-save-btn').click();
  await expect(page.locator('.cinematic-keyframe-item')).toHaveCount(2);
  await settle(page);

  // Compare playback with the actual state captured by the production store,
  // rather than merely comparing the two preference modes with one another.
  // That proves both modes reach the saved endpoint even if they were ever to
  // regress in the same way.
  const expectedFinalCamera = await page.evaluate(() => {
    const keyframes = window._cellucidUi.cinematicCamera
      .getKeyframeStore()
      .getAll();
    if (keyframes.length !== 2) {
      throw new Error('Reduced-motion path must own exactly two keyframes.');
    }
    const endpoint = keyframes[1];
    return {
      navigationMode: endpoint.navigationMode,
      orbit: endpoint.orbit,
      freefly: endpoint.freefly,
    };
  });

  await page.locator('#cinematic-set-all-duration').fill(
    String(PATH_DURATION_SECONDS)
  );
  await page.locator('#cinematic-set-all-btn').click();

  await page.evaluate(() => {
    const viewer = window._cellucidViewer;
    const state = viewer.getCameraState();
    state.orbit.theta -= 2.6;
    state.orbit.phi = 0.45;
    state.orbit.radius *= 0.35;
    state.orbit.targetRadius = state.orbit.radius;
    viewer.setCameraState(state);
  });
  // The idle samples that follow must see a scene that has finished every
  // multi-frame change (camera settlement, a backdrop fade, LOD), not one
  // two frames after the jump.
  await expect.poll(() => sceneQuietness(page), { timeout: 60_000 }).toBe('quiet');
  return expectedFinalCamera;
}

async function playAndMeasure(page, reducedMotion) {
  const idle = new Set();
  idle.add(await hashCanvas(page));
  await page.waitForTimeout(SAMPLE_INTERVAL_MS);
  idle.add(await hashCanvas(page));

  const playButton = page.locator('.cinematic-play-btn');
  // Keep the auto-hiding transport bar interactive.
  await page.mouse.move(VIEWPORT.width - 120, VIEWPORT.height / 2);
  await expect(playButton).toBeEnabled();
  // What the button says from here on, each time it changes: 'Pause' while a
  // path plays. Read afterwards, so a path that ended while a slow renderer
  // was still answering the click has played all the same.
  await playButton.evaluate(button => {
    window.__playButtonSaid = [];
    new MutationObserver(() => window.__playButtonSaid.push(button.title)).observe(button, { attributes: true, attributeFilter: ['title'] });
  });
  const said = () => page.evaluate(() => window.__playButtonSaid);
  // Play takes a click on its bottom edge: its hover lifts its look, never its box.
  await clickOnEdge(page, playButton, 'bottom');
  // Reduced motion completes synchronously and never enters the playback
  // frame loop; ordinary playback does. Assert that semantic state separately
  // from pixels (reduced motion's below, once it has ended), then wait until
  // the synchronous endpoint publication has reached the real canvas before
  // sampling it.
  if (!reducedMotion) await expect.poll(said).toContain('Pause');
  await waitForViewerPaint(page);

  const framesWhilePlaying = new Set();
  if (reducedMotion) {
    // Reduced motion asserts that every sample over the whole window is
    // identical, so this case looks at the whole window on the clock.
    for (let sample = 0; sample < SAMPLE_COUNT; sample += 1) {
      framesWhilePlaying.add(await hashCanvas(page));
      await page.waitForTimeout(SAMPLE_INTERVAL_MS);
    }
  } else {
    // Ordinary playback is proven the moment two frames differ, so sample
    // by presented frames, not by the clock: on a hosted renderer where one
    // frame takes seconds and a screenshot more, a clocked window of a few
    // hundred milliseconds sees one frame and calls the playback still. The
    // idle picture counts as a frame: a path whose first presented frame is
    // already its endpoint has moved the camera all the same. Sampling stops
    // at the proof (every sample costs a screenshot) or when playback ends.
    framesWhilePlaying.add([...idle][idle.size - 1]);
    while (framesWhilePlaying.size < 2) {
      if ((await playButton.getAttribute('title')) !== 'Pause') break;
      await waitForViewerPaint(page);
      framesWhilePlaying.add(await hashCanvas(page));
    }
  }

  await expect
    .poll(() => playButton.getAttribute('title'))
    .toBe('Play');
  if (reducedMotion) expect(await said()).not.toContain('Pause');
  // Both paths publish the exact endpoint synchronously before the stop that
  // flips the title. Let the viewer consume it on real frames, so any residual
  // motion would already have moved the camera off that endpoint.
  await waitForViewerPaint(page);
  if (!reducedMotion) framesWhilePlaying.add(await hashCanvas(page));

  return {
    finalCamera: await page.evaluate(
      () => window._cellucidViewer.getCameraState()
    ),
    framesWhilePlaying: framesWhilePlaying.size,
    idleFrames: idle.size,
  };
}

const PREFERENCE_CASES = Object.freeze([
  Object.freeze({
    preference: 'no-preference',
    reducedMotion: false,
    title: 'camera path animates without a reduced-motion preference',
  }),
  Object.freeze({
    preference: 'reduce',
    reducedMotion: true,
    title: 'camera path completes without animation for reduced motion',
  }),
]);

// Each preference owns a full real dataset bootstrap and GPU playback. Keeping
// them as separate contracts gives each independent operation the repository's
// normal timeout fence; combining both would make the second operation inherit time
// already consumed by the first on hosted macOS Firefox.
for (const scenario of PREFERENCE_CASES) {
  test(scenario.title, async ({ browser }) => {
    // Frame-driven from end to end: every click, screenshot and paint wait
    // below waits for a presented frame, and the scene draws a settle window
    // after each camera change. On
    // hosted macOS Firefox a frame takes seconds, a click and a screenshot several
    // times that (measured: 38_decisions_testing_and_hosted_runners/measurements.md). The
    // budget is the frame-driven WebGL specs' own, as in
    // presented-layout and studio-background.
    test.setTimeout(240_000);
    // The browser-only fixture must stay lazy: this contract owns the one
    // context whose media preference it is proving.
    expect(browser.contexts()).toHaveLength(0);
    const context = await browser.newContext({
      reducedMotion: scenario.preference,
      viewport: VIEWPORT,
    });
    const page = await context.newPage();
    try {
      const errors = observeProductErrors(page);
      const expectedFinalCamera = await preparePath(page);
      expect(
        await page.evaluate(
          () => window.matchMedia('(prefers-reduced-motion: reduce)').matches
        )
      ).toBe(scenario.reducedMotion);

      const measurement = await playAndMeasure(
        page,
        scenario.reducedMotion,
      );

      // Idle is still: any distinct frame measured below belongs to playback.
      expect(measurement.idleFrames).toBe(1);
      if (scenario.reducedMotion) {
        expect(measurement.framesWhilePlaying).toBe(1);
      } else {
        expect(measurement.framesWhilePlaying).toBeGreaterThan(1);
      }

      // Both execution paths must land on the exact state saved as keyframe 2.
      expect(measurement.finalCamera).toEqual(expectedFinalCamera);
      expect(errors).toEqual([]);
    } finally {
      await closeContextWithApplicationRetirement(context);
    }
  });
}

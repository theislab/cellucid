/**
 * Under `prefers-reduced-motion: reduce` the velocity overlay draws a
 * still picture of the flow (`stillFlowTrace`, velocity-overlay.js) and the
 * viewer requests no further frame once it is drawn; the picture is the same
 * every time it is traced (a camera moved away and back, the flow resumed and
 * stilled again); clearing the preference resumes the flow at once. Being
 * still, it also shows where the flow stands: over the neighbor edges, on the
 * screen as in a figure (`rendering/pane-layers.js`).
 */
import { closeContextWithApplicationRetirement, expect, test } from './helpers/test.mjs';
import { ENCODED_SAMPLE_CATALOG_URL } from './helpers/origins.mjs';
import { expectStarted } from './helpers/start.mjs';
import { openCollapsedPanels } from './helpers/panels.mjs';
import { act } from './helpers/compute-rows.mjs';
import { EDGE_RGB, layNeighborEdges } from './helpers/neighbor-edges.mjs';
import { sceneQuietness } from './helpers/frame-scheduling.mjs';
import { comparePixels } from './helpers/pixel-parity.mjs';
import { decodePng } from './helpers/png-pixels.mjs';
import { pageRenderer, untilSamePixels } from './helpers/settled-frame.mjs';
import {
  VECTOR_DATASET,
  expectVelocityBuilt,
  listVectorDataset,
  watchVelocityBuild,
} from './helpers/vector-catalog.mjs';
import { WITHOUT_NOTICES } from './helpers/what-pages-said.mjs';

const VIEWPORT = { width: 1440, height: 1000 };
// The middle of the plot, clear of the sidebar and the notification stack.
const CANVAS_CLIP = { x: 480, y: 240, width: 520, height: 420 };

/** The middle of the plot as it is on screen: RGBA, top row first, and its width. */
async function canvasPixels(page) {
  const image = decodePng(await page.screenshot({ clip: CANVAS_CLIP, ...WITHOUT_NOTICES }));
  if (image.channels === 4) return { width: image.width, rgba: image.pixels };
  const rgba = Buffer.alloc(image.width * image.height * 4, 255);
  for (let pixel = 0; pixel < image.width * image.height; pixel++) {
    image.pixels.copy(rgba, pixel * 4, pixel * 3, pixel * 3 + 3);
  }
  return { width: image.width, rgba };
}

/** Whether two pictures differ in any pixel. */
function differ(left, right) {
  return comparePixels(left.rgba, right.rgba, left.width).mismatched > 0;
}

/**
 * The picture after `away` and back: the same bytes as `reference`, the
 * picture before it, is null; otherwise what differs. While the two differ
 * both are drawn again as the scenes they stand for (`untilSamePixels`): the
 * picture traced again from its inputs, then the trip taken again. A software
 * renderer may run a program on other code before the trip than after it, so
 * a picture from before the trip is not a fixed one there; each round
 * compares a trip with the picture traced just before it. The test's budget
 * grows by the bound and a round, as long as the first one took.
 */
async function sameAfter(page, reference, away, label) {
  const timeout = test.info().config.metadata.expectTimeoutMs;
  const { verdict } = await untilSamePixels({
    draw: async round => {
      const started = Date.now();
      const before = round === 0 ? reference : await redrawnCanvasPixels(page);
      await away();
      if (round === 0) test.setTimeout(test.info().timeout + timeout + 2 * (Date.now() - started));
      return [before.rgba, (await canvasPixels(page)).rgba];
    },
    width: reference.width,
    timeout,
    renderer: await pageRenderer(page),
    label,
  });
  return verdict;
}

/** The picture drawn again from its inputs (the still flow traced again). */
async function redrawnCanvasPixels(page) {
  await page.evaluate(async () => {
    const { redrawViewer } = await import('/tests/browser/helpers/settled-frame.mjs');
    await redrawViewer(window._cellucidViewer);
  });
  return canvasPixels(page);
}

async function frames(page, count) {
  await page.evaluate(n => new Promise(resolve => {
    const step = () => (n-- <= 0 ? resolve() : requestAnimationFrame(step));
    requestAnimationFrame(step);
  }), count);
}

/** Settled, and the last frame asked for no next one, over several frames. */
async function stopped(page, message) {
  await expect.poll(() => sceneQuietness(page), { message, timeout: 60_000 }).toBe('quiet');
  const armed = () => page.evaluate(() => window._cellucidViewer.getFrameScheduleState().frameArmed);
  await frames(page, 2);
  expect(await armed(), `${message}: no frame requested`).toBe(false);
  await frames(page, 6);
  expect(await armed(), `${message}: still none`).toBe(false);
}

test('under reduced motion the velocity overlay is a still, repeatable picture that requests no frames', async ({ browser }) => {
  test.setTimeout(240_000);
  const context = await browser.newContext({ reducedMotion: 'reduce', viewport: VIEWPORT });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', error => errors.push(`page: ${error.stack || error.message}`));
  page.on('console', message => {
    if (message.type() === 'error') errors.push(`console: ${message.text()}`);
  });
  try {
    await listVectorDataset(page);
    await page.goto(
      `/?sampleCatalog=${ENCODED_SAMPLE_CATALOG_URL}&dataset=${VECTOR_DATASET.id}&acceptance=velocity-reduced-motion`,
      { waitUntil: 'domcontentloaded' },
    );
    await expectStarted(page);
    await openCollapsedPanels(page);
    await expect(page.locator('#dataset-name')).toHaveText(VECTOR_DATASET.name);
    await page.mouse.move(2, VIEWPORT.height - 2);
    await stopped(page, 'the plot before the overlay');
    const withoutOverlay = await canvasPixels(page);

    await watchVelocityBuild(page);
    await page.locator('#velocity-overlay-enabled').check();
    await expectVelocityBuilt(page);
    await page.mouse.move(2, VIEWPORT.height - 2);
    await stopped(page, 'the still picture');
    const picture = await canvasPixels(page);
    expect(differ(picture, withoutOverlay), 'the still picture is drawn').toBe(true);
    expect(
      await page.evaluate(() => window._cellucidViewer.getFrameScheduleState().animationCause),
    ).toBeNull();

    // Over the neighbor edges: the flow lights pixels an opaque edge covers, on the screen and in a figure. An
    // edge's color has no green, and the flow and its arrows are bright in it.
    const figure = async () => decodePng(Buffer.from((await act(page, 'view.picture', { source: 'figure', width: 640, height: 480, legend: false })).png, 'base64'));
    const showFlow = async on => {
      await page.locator('#velocity-overlay-enabled').setChecked(on);
      await page.mouse.move(2, VIEWPORT.height - 2);
      await stopped(page, `the edges ${on ? 'under the flow' : 'alone'}`);
    };
    await layNeighborEdges(page);
    await stopped(page, 'the edges under the flow');
    const [flowOnScreen, flowInFigure] = [await canvasPixels(page), await figure()];
    await showFlow(false);
    const [edgesOnScreen, edgesInFigure] = [await canvasPixels(page), await figure()];
    const flowOverEdges = (edges, flow, channels) => {
      let count = 0;
      for (let at = 0; at < edges.length; at += channels) {
        if (EDGE_RGB.every((value, channel) => edges[at + channel] === value) && flow[at + 1] > 128) count += 1;
      }
      return count;
    };
    expect(flowOverEdges(edgesOnScreen.rgba, flowOnScreen.rgba, 4), 'the flow over the edges on the screen').toBeGreaterThan(100);
    expect(flowOverEdges(edgesInFigure.pixels, flowInFigure.pixels, edgesInFigure.channels), 'the arrows over the edges in a figure').toBeGreaterThan(100);
    await page.evaluate(() => window._cellucidViewer.setShowConnectivity(false));
    await showFlow(true);

    // A camera moved away and back traces the picture again: the same one.
    const camera = await page.evaluate(() => window._cellucidViewer.getCameraState());
    let turned = null;
    expect(await sameAfter(page, picture, async () => {
      await page.evaluate(state => {
        // A zoom: the fixture's 2D view is Planar, where an orbit angle moves
        // nothing.
        state.orbit.radius *= 1.4;
        state.orbit.targetRadius = state.orbit.radius;
        window._cellucidViewer.setCameraState(state);
      }, camera);
      await stopped(page, 'the picture for another camera');
      turned = await canvasPixels(page);
      await page.evaluate(state => window._cellucidViewer.setCameraState(state), camera);
      await stopped(page, 'the picture back at the first camera');
    }, 'the same picture, traced again')).toBeNull();
    expect(differ(turned, picture), 'another camera, another view of the picture').toBe(true);

    // Clearing the preference resumes the flow at once; asking again stills
    // it into the same picture, whatever the flow did meanwhile.
    expect(await sameAfter(page, await canvasPixels(page), async () => {
      await page.emulateMedia({ reducedMotion: 'no-preference' });
      await expect.poll(
        () => page.evaluate(() => window._cellucidViewer.getFrameScheduleState().animationCause),
        { message: 'the flow animates without the preference' },
      ).toBe('overlay-flow');
      await frames(page, 30);
      await page.emulateMedia({ reducedMotion: 'reduce' });
      await stopped(page, 'stilled again');
    }, 'the same picture after the flow ran')).toBeNull();

    expect(errors).toEqual([]);
  } finally {
    await closeContextWithApplicationRetirement(context);
  }
});

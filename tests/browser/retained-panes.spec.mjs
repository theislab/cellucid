import { expect, test } from './helpers/test.mjs';
import { waitForPageAtRest } from './helpers/dataset-ready.mjs';

import { ENCODED_SAMPLE_CATALOG_URL } from './helpers/origins.mjs';
import { expectStarted } from './helpers/start.mjs';
import { pageRenderer, untilSame } from './helpers/settled-frame.mjs';

const DATASET_URL =
  `/?sampleCatalog=${ENCODED_SAMPLE_CATALOG_URL}&dataset=current-ui&acceptance=retained-panes-ci`;

/**
 * Retained panes (viewer.js): in a grid, a pane whose scene and camera did not
 * change keeps the pixels it drew, so dragging the camera of one pane of four
 * redraws one pane, and the image is exactly what a full redraw draws. A new
 * background is drawn everywhere, where no pane is too.
 */
test('a camera drag in one pane redraws only that pane, also when it pauses, and the image equals a full redraw', async ({ page }) => {
  const pageErrors = [];
  page.on('pageerror', error => pageErrors.push(error.message));
  await page.goto(DATASET_URL, { waitUntil: 'domcontentloaded' });
  await expectStarted(page);
  await expect(page.locator('#dataset-name')).toHaveText('Current UI fixture');
  await waitForPageAtRest(page);

  for (let kept = 0; kept < 3; kept++) {
    const before = await page.evaluate(() => window._cellucidViewer.getSnapshotViews().length);
    await page.evaluate(() => document.getElementById('split-keep-view-btn').click());
    await expect.poll(() => page.evaluate(() => window._cellucidViewer.getSnapshotViews().length)).toBe(before + 1);
  }
  await page.evaluate(() => {
    const select = document.getElementById('view-layout-mode');
    select.value = 'grid';
    select.dispatchEvent(new Event('change', { bubbles: true }));
  });
  await expect.poll(() => page.evaluate(() => window._cellucidViewer.getViewLayout().mode)).toBe('grid');
  // Linked cameras move every view of one representation together; unlinked,
  // a drag moves one pane's camera.
  await page.evaluate(() => window._cellucidViewer.setCamerasLocked(false));


  // Count point-pass draws in each animation frame (its timeline time, the
  // same for every callback of one frame): one a pane drawn. A drag moves
  // the camera in as many frames as the host draws while the pointer moves,
  // more than the moves on a slow one, so it is the draws of each frame that
  // are counted, not the moves.
  await page.evaluate(() => {
    const proto = WebGL2RenderingContext.prototype;
    const original = proto.drawArrays;
    const viewer = window._cellucidViewer;
    const pointCount = viewer.getPointCount();
    // A point-pass draw is one of the renderer's point programs' (the GPU
    // gather of a tree's draw order draws as many points with its own).
    const pointPrograms = new Set(Object.values(viewer.getHPRenderer().programs));
    window.__pointDraws = new Map();
    proto.drawArrays = function (mode, first, count) {
      if (mode === this.POINTS && first === 0 && count === pointCount
        && pointPrograms.has(this.getParameter(this.CURRENT_PROGRAM))) {
        const frame = document.timeline.currentTime;
        window.__pointDraws.set(frame, (window.__pointDraws.get(frame) ?? 0) + 1);
      }
      return original.apply(this, arguments);
    };
  });
  const frames = count => page.evaluate(n => new Promise(resolve => {
    const step = () => (n-- <= 0 ? resolve() : requestAnimationFrame(step));
    requestAnimationFrame(step);
  }), count);
  const settle = async () => {
    await expect.poll(
      () => page.evaluate(() => window._cellucidViewer.getFrameScheduleState().settled)
    ).toBe(true);
    await frames(6);
  };
  await waitForPageAtRest(page);
  await settle();

  // The first pane's rectangle in client coordinates.
  const pane = await page.evaluate(() => {
    const canvas = document.getElementById('glcanvas');
    const rect = canvas.getBoundingClientRect();
    const layout = window._cellucidViewer.getPresentedLayout();
    const first = layout.panes[0];
    const scale = rect.width / canvas.width;
    return {
      x: rect.left + (first.viewportX + first.viewportWidth / 2) * scale,
      y: rect.bottom - (first.viewportY + first.viewportHeight / 2) * scale,
    };
  });
  // Press first (a press may move focus, which redraws every pane once),
  // and count from when that redraw is over: the frame loop has settled.
  await page.mouse.move(pane.x, pane.y);
  await page.mouse.down();
  await settle();
  await page.evaluate(() => { window.__pointDraws.clear(); });
  for (let step = 1; step <= 8; step++) {
    await page.mouse.move(pane.x + step * 6, pane.y + step * 2);
    await frames(1);
  }
  const dragDraws = await page.evaluate(() => [...window.__pointDraws.values()]);

  // A drag that pauses, as a person's does: the camera settles with the button
  // still held (between two moves, on a GPU so slow that every move is a pause),
  // and a settled camera is a new framing the render controls look at. Nothing
  // on screen changes for it: looking at it would redraw all four panes (hosted macOS
  // Firefox).
  await page.evaluate(() => { window.__pointDraws.clear(); });
  for (let step = 1; step <= 3; step++) {
    await page.mouse.move(pane.x + 48 + step * 6, pane.y + 16 + step * 2);
    await settle();
  }
  const pausedDraws = await page.evaluate(() => [...window.__pointDraws.values()]);
  await page.mouse.up();
  await settle();

  // Exactly one pane a frame drawn while dragging (the camera of one pane
  // moved); never four.
  expect(dragDraws.length).toBeGreaterThan(0);
  expect(new Set(dragDraws)).toEqual(new Set([1]));
  expect(pausedDraws.length).toBeGreaterThan(0);
  expect(new Set(pausedDraws)).toEqual(new Set([1]));

  const capture = () => page.evaluate(() => {
    const gl = window._cellucidViewer.getGLContext();
    const pixels = new Uint8Array(gl.drawingBufferWidth * gl.drawingBufferHeight * 4);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.readPixels(0, 0, gl.drawingBufferWidth, gl.drawingBufferHeight, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
    let hash = 2166136261;
    for (let index = 0; index < pixels.length; index++) hash = Math.imul(hash ^ pixels[index], 16777619);
    return hash >>> 0;
  });
  // The image with three panes kept from earlier frames, then the image after
  // a public call (`resume`) redraws every pane: nothing on screen changes.
  // A software renderer may draw a pane's first frames otherwise than its
  // later ones, so the kept panes are no fixed picture there: while the two
  // differ, each round drags the first pane again (the others kept from the
  // full redraw before it) and redraws every pane again, until the two are
  // the same bytes or the suite's bound runs out (`untilSame`). The test's
  // budget grows by the bound and a round, four times as long as the first.
  const timeout = test.info().config.metadata.expectTimeoutMs;
  const { verdict } = await untilSame({
    draw: async round => {
      const started = Date.now();
      if (round > 0) {
        await page.mouse.move(pane.x, pane.y);
        await page.mouse.down();
        await settle();
        await page.mouse.move(pane.x + 6, pane.y + 2);
        await settle();
        await page.mouse.up();
        await settle();
      }
      const retained = await capture();
      await page.evaluate(() => window._cellucidViewer.resume());
      await settle();
      const full = await capture();
      if (round === 0) test.setTimeout(test.info().timeout + timeout + 4 * (Date.now() - started));
      return [retained, full];
    },
    compare: ([retained, full]) => (retained === full ? null : `the kept panes (${retained}) are not a full redraw (${full})`),
    timeout,
    renderer: await pageRenderer(page),
  });
  expect(verdict).toBeNull();

  // What no pane covers, beside the open sidebar, is the background too, and takes a new one with the panes.
  const uncovered = () => page.evaluate(() => {
    const gl = window._cellucidViewer.getGLContext();
    const pixel = new Uint8Array(4);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.readPixels(2, Math.floor(gl.drawingBufferHeight / 2), 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, pixel);
    return [...pixel];
  });
  expect(await page.evaluate(() => Math.min(...window._cellucidViewer.getPresentedLayout().panes.map(each => each.viewportX)))).toBeGreaterThan(2);
  for (const [background, color] of [['black', [0, 0, 0, 255]], ['white', [255, 255, 255, 255]]]) {
    await page.evaluate(mode => window._cellucidViewer.setBackground(mode), background);
    await settle();
    expect(await uncovered(), `beside the sidebar, on ${background}`).toEqual(color);
  }
  expect(pageErrors).toEqual([]);
});

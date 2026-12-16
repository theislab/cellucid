import { expect, test } from './helpers/test.mjs';

import { ENCODED_SAMPLE_CATALOG_URL } from './helpers/origins.mjs';
import { dismissWelcome } from './helpers/welcome.mjs';
import { pixelParityVerdict } from './helpers/pixel-parity.mjs';
import { pageRenderer, untilSame } from './helpers/settled-frame.mjs';

const DATASET_URL =
  `/?sampleCatalog=${ENCODED_SAMPLE_CATALOG_URL}&dataset=current-ui&acceptance=kept-views-memory-ci`;

/**
 * Any number of kept views (there is no view-count ceiling), and memory, not
 * a count, decides what stays on the GPU: when an allocation is refused, the
 * color stores and R8 textures of kept views that are not presented are
 * released first, and each is rebuilt from its own colors and alpha bytes
 * when it is shown again, drawing exactly what it drew before.
 */
test('six kept views draw in a grid, and views released under memory pressure come back exactly', async ({ page }) => {
  const pageErrors = [];
  page.on('pageerror', error => pageErrors.push(error.message));
  await page.goto(DATASET_URL, { waitUntil: 'domcontentloaded' });
  await dismissWelcome(page);
  await expect(page.locator('#dataset-name')).toHaveText('Current UI fixture');

  const keepView = async () => {
    const before = await page.evaluate(() => window._cellucidViewer.getSnapshotViews().length);
    await page.evaluate(() => document.getElementById('split-keep-view-btn').click());
    await expect.poll(() => page.evaluate(() => window._cellucidViewer.getSnapshotViews().length)).toBe(before + 1);
  };
  const setLayout = mode => page.evaluate(value => {
    const select = document.getElementById('view-layout-mode');
    select.value = value;
    select.dispatchEvent(new Event('change', { bubbles: true }));
  }, mode);
  const settled = () => expect.poll(
    () => page.evaluate(() => window._cellucidViewer.getFrameScheduleState().settled)
  ).toBe(true);
  // What the canvas shows, kept in the page with each pane's place and
  // camera, and where two captures differ: pane by pane, how many pixels, by
  // how much, and the first few, so a difference names the pane it is in and
  // what moved.
  await page.evaluate(() => {
    const viewer = window._cellucidViewer;
    window.__keptViewCaptures = {};
    window.__keptViewCapture = (key, pixels) => {
      const gl = viewer.getGLContext();
      window.__keptViewCaptures[key] = {
        width: gl.drawingBufferWidth,
        height: gl.drawingBufferHeight,
        pixels,
        panes: viewer.getPresentedLayout().panes.map(pane => ({
          viewId: pane.viewId,
          // Framebuffer viewport, bottom-origin like readPixels.
          rect: [pane.viewportX, pane.viewportY, pane.viewportWidth, pane.viewportHeight],
          // The camera the pane was drawn with, to the digit: a pane whose
          // camera moved between captures differs for that reason, not for
          // the rebuild of its stores.
          camera: viewer.getViewCameraState(pane.viewId),
        })),
      };
    };
    window.__keptViewDifferences = (a, b) => {
      const before = window.__keptViewCaptures[a];
      const after = window.__keptViewCaptures[b];
      if (before.width !== after.width || before.height !== after.height) {
        return [{ canvas: [before.width, before.height, after.width, after.height] }];
      }
      if (JSON.stringify(before.panes) !== JSON.stringify(after.panes)) {
        return [{ layout: [before.panes, after.panes] }];
      }
      const found = [];
      for (const pane of before.panes) {
        const [x0, y0, width, height] = pane.rect;
        let count = 0;
        let maxDelta = 0;
        const first = [];
        for (let y = y0; y < y0 + height; y++) {
          for (let x = x0; x < x0 + width; x++) {
            const offset = (y * before.width + x) * 4;
            let delta = 0;
            for (let channel = 0; channel < 4; channel++) {
              delta = Math.max(delta, Math.abs(before.pixels[offset + channel] - after.pixels[offset + channel]));
            }
            if (delta === 0) continue;
            count++;
            maxDelta = Math.max(maxDelta, delta);
            if (first.length < 4) {
              first.push([x, y, [...before.pixels.subarray(offset, offset + 4)], [...after.pixels.subarray(offset, offset + 4)]]);
            }
          }
        }
        if (count > 0) found.push({ viewId: pane.viewId, lit: width * height, mismatched: count, maxDelta, first });
      }
      return found;
    };
  });
  const capture = name => page.evaluate(async key => {
    const { readViewerPixels } = await import('/tests/browser/helpers/settled-frame.mjs');
    window.__keptViewCapture(key, readViewerPixels(window._cellucidViewer));
  }, name);
  // The scene drawn again (`redrawnViewerPixels`) and kept under `name`.
  const redraw = name => page.evaluate(async key => {
    const { redrawnViewerPixels } = await import('/tests/browser/helpers/settled-frame.mjs');
    window.__keptViewCapture(key, await redrawnViewerPixels(window._cellucidViewer));
  }, name);
  // How two captures compare, pane by pane: null when they are the same bytes.
  const differences = (left, right) => page.evaluate(([a, b]) => window.__keptViewDifferences(a, b), [left, right]);
  const paneVerdict = found => (found.length === 0 ? null : found.map(pane => (
    pane.mismatched === undefined ? JSON.stringify(pane) : pixelParityVerdict(pane, `pane ${pane.viewId}`)
  )).join('; '));
  // Null when the captures `left` and `right`, both of the scene shown now,
  // are the same bytes, pane by pane; otherwise where they differ. While they
  // differ both are drawn again, until they are the same bytes or the suite's
  // bound runs out (`untilSame`): a software renderer may run a program's
  // first draws on other code than its later ones.
  const sameAs = async (left, right) => (await untilSame({
    draw: async round => {
      if (round > 0) {
        await redraw(left);
        await redraw(right);
      }
      return differences(left, right);
    },
    compare: paneVerdict,
    timeout: test.info().config.metadata.expectTimeoutMs,
    renderer: await pageRenderer(page),
  })).verdict;
  const released = () => page.evaluate(() => [
    ...window._cellucidViewer.getHPRenderer().snapshotBuffers.values(),
  ].filter(snapshot => snapshot.storesReleased === true).length);
  // What each kept view holds on the GPU: its color store and R8 alpha
  // texture read back and hashed, and whether its store is in its geometry's
  // draw order. A pixel difference after the rebuild then says whether the
  // renderer rebuilt different bytes or drew the same bytes differently.
  const storeFingerprints = () => page.evaluate(() => {
    const viewer = window._cellucidViewer;
    const gl = viewer.getGLContext();
    const renderer = viewer.getHPRenderer();
    const hash = bytes => {
      let h = 2166136261 ^ bytes.length;
      for (let i = 0; i < bytes.length; i++) h = Math.imul(h ^ bytes[i], 16777619);
      return h >>> 0;
    };
    const out = {};
    const framebuffer = gl.createFramebuffer();
    const previousFramebuffer = gl.getParameter(gl.READ_FRAMEBUFFER_BINDING);
    try {
      for (const snapshot of renderer.snapshotBuffers.values()) {
        if (snapshot.storesReleased === true || !snapshot.buffer) {
          out[snapshot.id] = { released: true };
          continue;
        }
        // A segmented color store (point-store-segments.js): every segment,
        // read with the GL calls (the renderer facade hands stores out
        // read-only).
        const colors = new Uint8Array(snapshot.bufferByteLength);
        for (let index = 0; index < snapshot.buffer.segments.length; index++) {
          const segment = snapshot.buffer.segments[index];
          gl.bindBuffer(gl.ARRAY_BUFFER, segment.buffer);
          gl.getBufferSubData(gl.ARRAY_BUFFER, 0, colors, segment.first * 4, segment.count * 4);
        }
        gl.bindBuffer(gl.ARRAY_BUFFER, null);
        const plan = snapshot.alphaTexPlan;
        const alpha = new Uint8Array(plan.width * plan.rows);
        gl.bindFramebuffer(gl.READ_FRAMEBUFFER, framebuffer);
        gl.framebufferTextureLayer(gl.READ_FRAMEBUFFER, gl.COLOR_ATTACHMENT0, snapshot.alphaTexture, 0, 0);
        gl.readPixels(0, 0, plan.width, plan.rows, gl.RED, gl.UNSIGNED_BYTE, alpha);
        const geometry = renderer._snapshotGeometryPools?.get(snapshot.geometryGeneration) ?? null;
        const expectedOrder = geometry === null || snapshot.geometryGeneration === renderer._liveGeometryGeneration
          ? (renderer._liveOrder ?? null)
          : (geometry.order ?? null);
        out[snapshot.id] = {
          colorBytes: colors.length,
          colorHash: hash(colors),
          alphaHash: hash(alpha),
          storeInGeometryOrder: (snapshot.colorOwner?.order ?? null) === expectedOrder,
          glError: gl.getError(),
        };
      }
    } finally {
      gl.bindFramebuffer(gl.READ_FRAMEBUFFER, previousFramebuffer);
      gl.deleteFramebuffer(framebuffer);
    }
    return out;
  });

  // Five kept views: more than four views.
  for (let index = 0; index < 5; index++) await keepView();
  await setLayout('grid');
  await expect.poll(() => page.evaluate(() => window._cellucidViewer.getPresentedLayout().panes.length)).toBe(6);
  await settled();
  await capture('grid-before');
  const storesBefore = await storeFingerprints();
  // The same scene drawn again draws the same pixels: the baseline that
  // makes the comparison after the release mean something on this GPU.
  await page.evaluate(() => window._cellucidViewer.setFrameInvalidationTracing(false));
  await settled();
  await capture('grid-redrawn');
  expect(await sameAs('grid-before', 'grid-redrawn')).toBeNull();

  // Show one view alone: the other four kept views are dormant. The next
  // store allocated is refused once, as a device out of memory refuses it,
  // while the shown view republishes the same colors and visibility (a
  // store replacement, which allocates). Then show the grid again: every
  // released view is rebuilt from its own colors and alpha bytes.
  const releaseAndRebuild = async () => {
    await setLayout('single');
    // The layout is changed by an action: a kept view is dormant once a frame
    // has presented the one view alone. Settled before that frame is the grid
    // still (on WebKit nothing is dormant then, so the refused
    // allocation has nothing to release and is thrown).
    await expect.poll(() => page.evaluate(() => window._cellucidViewer.getPresentedLayout().panes.length)).toBe(1);
    await settled();
    await page.evaluate(() => {
      // The first store sized is refused as a device out of memory refuses
      // it: it holds nothing, and the error queue holds OUT_OF_MEMORY. Its
      // check, once the GPU has run it, lets the dormant views' stores go and
      // the shown view's store is made again.
      const proto = WebGL2RenderingContext.prototype;
      const { bufferData, getError } = proto;
      let pending = false;
      proto.bufferData = function (target, data, usage) {
        proto.bufferData = bufferData;
        pending = true;
        return bufferData.call(this, target, 0, usage);
      };
      proto.getError = function () {
        if (pending) {
          pending = false;
          proto.getError = getError;
          return this.OUT_OF_MEMORY;
        }
        return getError.call(this);
      };
      const viewer = window._cellucidViewer;
      const shown = viewer.getPresentedLayout().panes[0].viewId;
      viewer.updateSnapshotAttributes(shown, {
        colors: Uint8Array.from(viewer.getViewColors(shown)),
        transparency: Uint8Array.from(viewer.getViewTransparency(shown)),
      });
    });
    await settled();
    expect(await released()).toBe(4);
    expect(pageErrors).toEqual([]);
    await setLayout('grid');
    await expect.poll(() => page.evaluate(() => window._cellucidViewer.getPresentedLayout().panes.length)).toBe(6);
    await settled();
    expect(await released()).toBe(0);
  };
  const tripStarted = Date.now();
  await releaseAndRebuild();
  await capture('grid-after');
  const tripMs = Date.now() - tripStarted;
  const storesAfter = await storeFingerprints();
  // The rebuilt stores hold the bytes the released ones held, in the same
  // order, and are drawn with the same cameras and viewports: the same pixels.
  expect(storesAfter).toEqual(storesBefore);
  // The rebuilt stores are new, and a software renderer may draw a store's
  // first frames otherwise than its later ones, so neither side is a fixed
  // picture there. While the two differ, each round draws the grid again
  // (`redrawnViewerPixels`), releases and rebuilds the stores again, and
  // draws the grid of the new stores as many times as the one before it, until
  // the two are the same bytes or the suite's bound runs out (`untilSame`).
  // The test's budget grows by the bound and a round, three trips as long as
  // the first.
  const timeout = test.info().config.metadata.expectTimeoutMs;
  test.setTimeout(test.info().timeout + timeout + 3 * tripMs);
  // How many times the grid of the stores rebuilt last was drawn and read.
  let drawnSinceRebuild = 1;
  const { verdict } = await untilSame({
    draw: async round => {
      if (round > 0) {
        await redraw('grid-redrawn');
        const draws = drawnSinceRebuild + 1;
        await releaseAndRebuild();
        await capture('grid-after');
        for (let drawn = 1; drawn < draws; drawn++) await redraw('grid-after');
        drawnSinceRebuild = draws;
      }
      return differences('grid-redrawn', 'grid-after');
    },
    compare: paneVerdict,
    timeout,
    renderer: await pageRenderer(page),
  });
  expect(verdict).toBeNull();
  expect(pageErrors).toEqual([]);
});

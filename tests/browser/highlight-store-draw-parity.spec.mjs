/**
 * Highlights drawn from the view's point store are the highlights drawn from
 * records of their own, pixel for pixel.
 *
 * A highlight of many cells is drawn from the point store the view already
 * holds on the GPU (`rendering/highlight-renderer.js`, `rebuildBuffer`): its
 * positions, with a color word for every slot written on the GPU from the
 * highlight and visibility bytes, the cells not admitted rejected by the
 * vertex shader. At a reduced level of detail the records are the level's
 * members in the store's own order (the level is the store's first slots),
 * so the two draws submit the same rings in the same order and must give
 * identical pixels. The level is forced, the store has adopted its tree's
 * order before either capture, the pulse is pinned to one phase and every
 * frame is drawn whole. While some cells are not read each ring takes its own
 * cell's size, from the record's byte or from the view's colors on the GPU.
 */

import { expect, test } from './helpers/test.mjs';
import { ENCODED_SAMPLE_CATALOG_URL } from './helpers/origins.mjs';
import { expectStarted } from './helpers/start.mjs';
import { loadSyntheticDataset } from './helpers/synthetic-dataset.mjs';
import { UNREAD_ALPHA_BYTE } from '../../assets/js/rendering/alpha-visibility.js';

const FIXTURE_URL =
  `/?sampleCatalog=${ENCODED_SAMPLE_CATALOG_URL}` +
  '&dataset=current-ui&acceptance=highlight-store-draw-parity-ci';
const POINT_COUNT = 40_000;
// A reduced level (rendering/high-perf/draw-order.js `lodLadder`: 9,306 of
// the 40,000 cells), below the highlights of either test.
const LEVEL = 10;

async function loadAtlas(page) {
  await page.goto(FIXTURE_URL, { waitUntil: 'domcontentloaded' });
  await expectStarted(page);
  await loadSyntheticDataset(page, { pointCount: POINT_COUNT, pattern: 'atlas' });
}

/** The frame drawn with highlights from records, then from the store. */
function compareDraws(page) {
  return page.evaluate(async timeout => {
    const { untilSamePixels, rendererOf } = await import('/tests/browser/helpers/settled-frame.mjs');
    const viewer = window._cellucidViewer;
    const gl = viewer.getGLContext();
    const frames = count => new Promise(resolve => {
      const step = () => (count-- <= 0 ? resolve() : requestAnimationFrame(step));
      requestAnimationFrame(step);
    });
    const capture = async fromStore => {
      viewer.setHighlightStoreDrawing(fromStore);
      // Frames until the change made is drawn: the viewer clears its
      // invalidation when it draws the frame that shows it.
      do {
        await frames(1);
      } while (viewer.getFrameScheduleState().invalidated);
      const width = gl.drawingBufferWidth;
      const height = gl.drawingBufferHeight;
      const pixels = new Uint8Array(width * height * 4);
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      gl.readPixels(0, 0, width, height, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
      return { pixels, width, storeViews: viewer.getHighlightStoreDrawnViewCount() };
    };
    // Records, then the store. While the two differ both are drawn again,
    // until they are the same bytes or the suite's bound runs out
    // (`untilSamePixels`): a software renderer may run a program's first draws on
    // other code than its later ones.
    let records = null;
    let store = null;
    const { verdict, report } = await untilSamePixels({
      draw: async () => {
        records = await capture(false);
        store = await capture(true);
        return [records.pixels, store.pixels];
      },
      width: gl.drawingBufferWidth,
      timeout,
      renderer: rendererOf(gl),
      label: 'records vs store',
    });
    return { lit: report.lit, verdict, recordViews: records.storeViews, storeViews: store.storeViews };
  }, test.info().config.metadata.expectTimeoutMs);
}

test('highlights drawn from the point store are the highlights drawn from records', async ({ page }) => {
  test.setTimeout(300_000);
  await loadAtlas(page);
  for (const [label, every, readEvery] of [['every cell', 1, 1], ['every other cell', 2, 1], ['every other cell while two in three are not read', 2, 3]]) {
    await test.step(`highlights of ${label} drawn from the point store are the highlights drawn from records`, async () => {
      await page.evaluate(({ pointCount, every, readEvery, level, unread }) => {
        const viewer = window._cellucidViewer;
        // One highlight at a time: the one of the step before is removed.
        window._cellucidState.clearHighlightsOnAllPages();
        viewer.setAntialiasing(false);
        viewer.setAdaptiveLOD(true);
        viewer.setFrustumCulling(false);
        viewer.setForceLOD(level);
        viewer.setBaseLayerCaching(false);
        viewer.setHighlightAnimationTime(12.375);
        const cells = new Uint32Array(Math.ceil(pointCount / every));
        for (let i = 0; i < cells.length; i++) cells[i] = i * every;
        window._cellucidState.addHighlightDirect({ type: 'annotation', label: 'store', cellIndices: cells });
        const colors = viewer.getViewColors('live');
        for (let i = 0; i < pointCount; i++) colors[i * 4 + 3] = i % readEvery === 0 ? 255 : unread;
        viewer.updateColors(colors);
      }, { pointCount: POINT_COUNT, every, readEvery, level: LEVEL, unread: UNREAD_ALPHA_BYTE });
      // The tree has landed and the store is drawn in its order at the level,
      // which is drawn by rank before that.
      await expect
        .poll(() => page.evaluate(() => {
          const viewer = window._cellucidViewer;
          return viewer.isPresentedGeometrySettled() ? viewer.getCurrentLODLevel('live') : 'a tree to come';
        }), { timeout: 60_000 })
        .toBe(LEVEL);
      // Nothing but the pulse still changes the frame (fades, bakes, levels).
      await expect
        .poll(() => page.evaluate(() => {
        // A pulse frame drawn, only the pulse left, and no change still owed a
        // frame (the cause of the last frame drawn alone says nothing of that).
        const schedule = window._cellucidViewer.getFrameScheduleState();
        return schedule.lastCause === 'highlight' && schedule.animationCause === 'highlight' && !schedule.invalidated
          ? 'highlight'
          : `${schedule.lastCause}/${schedule.animationCause}${schedule.invalidated ? '/invalidated' : ''}`;
      }), { timeout: 60_000 })
        .toBe('highlight');
      const result = await compareDraws(page);
      expect(result.recordViews).toBe(0);
      expect(result.storeViews).toBe(1);
      expect(result.lit).toBeGreaterThan(1_000);
      expect(result.verdict).toBeNull();
    });
  }
});
